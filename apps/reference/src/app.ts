import { defineApp } from "@lago-morph/prototype-framework";
import { config, secrets } from "./server/env";
import { children, parents } from "./server/evolution";
import { caseRoutes } from "./server/routes/cases";
import { errorRoutes } from "./server/routes/errors";
import { fileRoutes } from "./server/routes/files";
import { fixtureRoutes } from "./server/routes/fixture";
import { kvRoutes } from "./server/routes/kv";
import { levelRoutes } from "./server/routes/levels";
import { pageRoutes } from "./server/routes/pages";
import { refRoutes } from "./server/routes/ref";
import { schedules } from "./server/schedules";
import { authors, blobs, posts, tags } from "./server/schema";

/** The compliance reference app (COMPL §2). Its routes are listed in ROUTES.md. */
export const app = defineApp({
  name: "reference",
  config,
  secrets,
  tables: { authors, posts, tags, blobs, parents, children },
  routes: (api) => {
    refRoutes(api);
    levelRoutes(api);
    errorRoutes(api);
    kvRoutes(api);
    fileRoutes(api);
    fixtureRoutes(api);
    caseRoutes(api);
  },
  pages: (app) => {
    pageRoutes(app);
  },
  // Headers on every response by path, the shell and static files included (ROUTES.md "Headers").
  headers: {
    "/*": { "X-Robots-Tag": "noindex" },
    "/status": { "Referrer-Policy": "no-referrer" },
    "/reports/*": { "Referrer-Policy": "same-origin", "X-Content-Type-Options": null },
  },
  schedules,
});

export default app;
