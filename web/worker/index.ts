// The whole backend: a small JSON API on top of D1. Static files are served by
// Cloudflare before this runs; only /api/* reaches this Worker.
// The handlers live in auth.ts, passkeys.ts, household.ts, entries.ts, recurring.ts, spending.ts
// and desktop.ts (the desktop app, with its own kind of key).

import { changePassword, login, logout, me, signup } from "./auth";
import { desktopBudgets, desktopHousehold, desktopImport, desktopRemove, revokeDesktopKey } from "./desktop";
import { addEntry, editEntry, unvoidEntry, voidEntry } from "./entries";
import { createHousehold, getHousehold, joinHousehold, purgeVoided, resetHousehold, setSplit } from "./household";
import {
  confirm,
  confirmOptions,
  deletePasskey,
  disablePassword,
  enablePassword,
  getAccount,
  loginOptions,
  loginVerify,
  registerOptions,
  registerVerify,
} from "./passkeys";
import { assertSameOrigin, type Env, HttpError, json } from "./http";
import { createRecurring, stopRecurring, updateRecurring } from "./recurring";
import { deleteBatch, getSpending, importStatement, moveSpending } from "./spending";

type Handler = (request: Request, env: Env, id: string) => Promise<Response>;
type Routes = { GET?: Record<string, Handler>; POST?: Record<string, Handler> };

// ":id" in a path matches one id (letters, digits, _ and -) and is passed to the handler.

/** The desktop app: a desktop key, never a cookie (see desktop.ts). */
const DESKTOP: Routes = {
  GET: { "/api/desktop/household": desktopHousehold },
  POST: {
    "/api/desktop/import": desktopImport,
    "/api/desktop/budgets": desktopBudgets,
    "/api/desktop/uploads/:id/remove": desktopRemove,
  },
};

/** The app in the browser: a session cookie, and every POST from this site only. */
const APP: Routes = {
  GET: {
    "/api/me": me,
    "/api/household": getHousehold,
    "/api/spending": getSpending,
    "/api/account": getAccount,
  },
  POST: {
    "/api/password": changePassword,
    "/api/signup": signup,
    "/api/login": login,
    "/api/logout": logout,
    "/api/passkeys/register/options": registerOptions,
    "/api/passkeys/register/verify": registerVerify,
    "/api/passkeys/login/options": loginOptions,
    "/api/passkeys/login/verify": loginVerify,
    "/api/confirm/options": confirmOptions,
    "/api/confirm": confirm,
    "/api/password/disable": disablePassword,
    "/api/password/enable": enablePassword,
    "/api/desktop-keys/:id/delete": revokeDesktopKey,
    "/api/passkeys/:id/delete": deletePasskey,
    "/api/household": createHousehold,
    "/api/household/join": joinHousehold,
    "/api/household/split": setSplit,
    "/api/household/purge-voided": purgeVoided,
    "/api/household/reset": resetHousehold,
    "/api/statements/import": importStatement,
    "/api/spending/move": moveSpending,
    "/api/statements/:id/delete": deleteBatch,
    "/api/recurring": createRecurring,
    "/api/recurring/:id/update": updateRecurring,
    "/api/recurring/:id/stop": stopRecurring,
    "/api/entries": addEntry,
    "/api/entries/:id/void": voidEntry,
    "/api/entries/:id/unvoid": unvoidEntry,
    "/api/entries/:id/edit": editEntry,
  },
};

const ID = /^[\w-]+$/;

/** The handler for this method and path, and the path's id if it has one. */
function route(routes: Routes, method: string, pathname: string): [Handler, string] | null {
  const table = routes[method as keyof Routes];
  if (!table) return null;
  if (Object.hasOwn(table, pathname)) return [table[pathname], ""];
  const parts = pathname.split("/");
  for (const [pattern, handler] of Object.entries(table)) {
    const want = pattern.split("/");
    if (!pattern.includes(":id") || want.length !== parts.length) continue;
    const i = want.indexOf(":id");
    if (ID.test(parts[i]) && want.every((w, j) => j === i || w === parts[j])) return [handler, parts[i]];
  }
  return null;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    try {
      const desktop = pathname.startsWith("/api/desktop/");
      if (!desktop && request.method === "POST") assertSameOrigin(request);
      const found = route(desktop ? DESKTOP : APP, request.method, pathname);
      if (!found) throw new HttpError(404, "Not found.");
      const [handler, id] = found;
      return await handler(request, env, id);
    } catch (err) {
      if (err instanceof HttpError)
        return json({ error: err.message, ...(err.code && { code: err.code }) }, err.status);
      console.error(err);
      return json({ error: "Something went wrong on the server." }, 500);
    }
  },
} satisfies ExportedHandler<Env>;
