import { count, desc, eq, gt, lt, sql } from "drizzle-orm";

import { Item, NewShare } from "~/domain/share";
import { generateId, generatePin, open, sameSecret, seal } from "./crypto";
import { type Db } from "./db/open";
import { shares } from "./db/schema";

const DAY = 86_400_000;
/** Wrong PINs in a row before a share locks. At 73 bits the PIN is not guessable; this stops a script hammering one. */
export const MAX_ATTEMPTS = 5;
export const LOCKOUT_MS = 15 * 60_000;
/** The lock after one wrong PIN that could not be counted: the same guessing rate as MAX_ATTEMPTS per LOCKOUT_MS. */
export const UNCOUNTED_LOCK_MS = LOCKOUT_MS / MAX_ATTEMPTS;
/** Expired shares stay in the admin list this long, so one can still be extended, then go. */
export const PURGE_AFTER_MS = 30 * DAY;

export type Unlock =
  | { status: "ok"; title: string; items: Item[]; expiresAt: Date }
  | { status: "missing" }
  | { status: "wrong"; remaining: number }
  | { status: "locked"; until: Date };

export type ShareSummary = {
  id: string;
  title: string;
  pin: string;
  itemCount: number;
  createdAt: Date;
  expiresAt: Date;
  views: number;
  lastViewedAt: Date | null;
  lockedUntil: Date | null;
};

const pinContext = (id: string) => `lockbox/pin/${id}`;
const itemsContext = (id: string) => `lockbox/items/${id}`;

/** `held` maps a share's id to the end of its lock in memory, for a wrong PIN that could not be counted. */
export function createShares(db: Db, key: Buffer, now: () => Date = () => new Date(), held = new Map<string, Date>()) {
  const row = (id: string) => db.select().from(shares).where(eq(shares.id, id)).get();
  const readItems = (id: string, sealed: string) => Item.array().parse(JSON.parse(open(key, sealed, itemsContext(id))));

  function purge() {
    db.delete(shares)
      .where(lt(shares.expiresAt, new Date(now().getTime() - PURGE_AFTER_MS)))
      .run();
  }

  return {
    /** Stores a share and returns its id and PIN. The PIN is shown once here and on the admin page. */
    create(input: NewShare) {
      const share = NewShare.parse(input);
      purge();
      const id = generateId();
      const pin = generatePin();
      const createdAt = now();
      const expiresAt = new Date(createdAt.getTime() + share.expiresInDays * DAY);
      db.insert(shares)
        .values({
          id,
          title: share.title,
          pin: seal(key, pin, pinContext(id)),
          items: seal(key, JSON.stringify(share.items), itemsContext(id)),
          itemCount: share.items.length,
          createdAt,
          expiresAt,
        })
        .run();
      return { id, pin, expiresAt };
    },

    /**
     * Checks a PIN and returns the items only when it matches. A missing and an expired share answer
     * the same, so a guessed id says nothing. A wrong PIN whose count cannot be written is an error and
     * locks the share in memory for UNCOUNTED_LOCK_MS. A lock, stored or in memory, answers before the PIN
     * is compared. The view count may fail: a full disk does not keep a share shut.
     */
    unlock(id: string, pin: string): Unlock {
      const at = now();
      let wrong = false;
      const check = (tx: Pick<Db, "select" | "update">): Unlock => {
        const share = tx.select().from(shares).where(eq(shares.id, id)).get();
        if (!share || share.expiresAt <= at) return { status: "missing" } as const;
        const until = new Date(Math.max(share.lockedUntil?.getTime() ?? 0, held.get(id)?.getTime() ?? 0));
        if (until > at) return { status: "locked", until } as const;
        if (!sameSecret(pin, open(key, share.pin, pinContext(id)))) {
          wrong = true;
          const failed = share.failedAttempts + 1;
          if (failed >= MAX_ATTEMPTS) {
            const until = new Date(at.getTime() + LOCKOUT_MS);
            tx.update(shares).set({ failedAttempts: 0, lockedUntil: until }).where(eq(shares.id, id)).run();
            return { status: "locked", until } as const;
          }
          tx.update(shares).set({ failedAttempts: failed }).where(eq(shares.id, id)).run();
          return { status: "wrong", remaining: MAX_ATTEMPTS - failed } as const;
        }
        if (share.failedAttempts || share.lockedUntil) {
          tx.update(shares).set({ failedAttempts: 0, lockedUntil: null }).where(eq(shares.id, id)).run();
        }
        return { status: "ok", title: share.title, items: readItems(id, share.items), expiresAt: share.expiresAt } as const;
      };
      let result: Unlock;
      try {
        result = db.transaction(check);
      } catch (error) {
        if (wrong) {
          for (const [other, until] of held) if (until <= at) held.delete(other);
          held.set(id, new Date(at.getTime() + UNCOUNTED_LOCK_MS));
        }
        throw error;
      }
      if (result.status === "ok") {
        try {
          db.update(shares)
            .set({ views: sql`${shares.views} + 1`, lastViewedAt: at })
            .where(eq(shares.id, id))
            .run();
        } catch (error) {
          console.error("A share opened, but its view was not counted:", error);
        }
      }
      return result;
    },

    /** Every share, newest first, with its PIN. Admin only. */
    list(): ShareSummary[] {
      purge();
      return db
        .select()
        .from(shares)
        .orderBy(desc(shares.createdAt))
        .all()
        .map((s) => ({
          id: s.id,
          title: s.title,
          pin: open(key, s.pin, pinContext(s.id)),
          itemCount: s.itemCount,
          createdAt: s.createdAt,
          expiresAt: s.expiresAt,
          views: s.views,
          lastViewedAt: s.lastViewedAt,
          lockedUntil: s.lockedUntil && s.lockedUntil > now() ? s.lockedUntil : null,
        }));
    },

    /** How many shares exist and how many have not expired. No titles, ids, or PINs. */
    counts() {
      purge();
      const total = db.select({ n: count() }).from(shares).get()?.n ?? 0;
      const active = db.select({ n: count() }).from(shares).where(gt(shares.expiresAt, now())).get()?.n ?? 0;
      return { total, active };
    },

    /** The items without a PIN, for the admin preview. Expired shares open too. */
    peek(id: string) {
      const share = row(id);
      return share ? { title: share.title, items: readItems(id, share.items) } : null;
    },

    /** Moves the expiry to `days` from now, unless it is already later, and clears a lockout. */
    extend(id: string, days: number) {
      const share = row(id);
      if (!share) return null;
      const target = new Date(now().getTime() + days * DAY);
      const expiresAt = share.expiresAt > target ? share.expiresAt : target;
      db.update(shares).set({ expiresAt, lockedUntil: null, failedAttempts: 0 }).where(eq(shares.id, id)).run();
      held.delete(id);
      return expiresAt;
    },

    /** Ends a lockout early, for a viewer who mistyped and asked. */
    clearLockout(id: string) {
      db.update(shares).set({ lockedUntil: null, failedAttempts: 0 }).where(eq(shares.id, id)).run();
      held.delete(id);
    },

    /** A new PIN, so the old one stops working. */
    rotatePin(id: string) {
      if (!row(id)) return null;
      const pin = generatePin();
      db.update(shares)
        .set({ pin: seal(key, pin, pinContext(id)), lockedUntil: null, failedAttempts: 0 })
        .where(eq(shares.id, id))
        .run();
      held.delete(id);
      return pin;
    },

    remove(id: string) {
      db.delete(shares).where(eq(shares.id, id)).run();
      held.delete(id);
    },
  };
}

export type Shares = ReturnType<typeof createShares>;
