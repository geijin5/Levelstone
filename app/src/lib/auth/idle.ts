/** Signing out after inactivity: the choices and timings the server and the browser share. */
export const IDLE_CHOICES = [
  { minutes: 5, label: "5 minutes" },
  { minutes: 15, label: "15 minutes" },
  { minutes: 30, label: "30 minutes" },
  { minutes: 60, label: "1 hour" },
  { minutes: 120, label: "2 hours" },
  { minutes: 480, label: "8 hours" },
  { minutes: 0, label: "Never" },
] as const;

/** the browser warns this long before signing out */
export const IDLE_WARN_SECONDS = 60;
/** while someone is active, the browser tells the server at most this often */
export const IDLE_PING_SECONDS = 60;
/** the server writes last_seen_at at most this often */
export const IDLE_TOUCH_SECONDS = 30;
/**
 * The server's limit is this much longer than the browser's. last_seen_at can trail real activity by
 * a ping plus a touch, so without it someone could be signed out early. Keep it above their sum.
 */
export const IDLE_GRACE_SECONDS = 120;
