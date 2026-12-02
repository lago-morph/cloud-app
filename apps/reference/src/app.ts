import { defineApp } from "@lago-morph/prototype-framework";
import { AUTH_MODE } from "./server/auth-mode";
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
import { signInPages, signInRoutes } from "./server/routes/sign-in";
import { authors, blobs, posts, signinAccounts, signinAttempts, tags } from "./server/schema";

/** The compliance reference app (COMPL §2). Its routes are listed in ROUTES.md. */
export const app = defineApp({
  name: "reference",
  config,
  secrets,
  tables: { authors, posts, tags, blobs, parents, children, signinAccounts, signinAttempts },
  auth: AUTH_MODE,
  routes: (api) => {
    refRoutes(api);
    levelRoutes(api);
    errorRoutes(api);
    kvRoutes(api);
    fileRoutes(api);
    fixtureRoutes(api);
    caseRoutes(api);
    signInRoutes(api);
  },
  pages: (app) => {
    pageRoutes(app);
    signInPages(app);
  },
});

export default app;
