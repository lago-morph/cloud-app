import { configBoolean, configInteger, configString, configStringList, type AppDefinition, type AppEnv, type SecretNames } from "@lago-morph/prototype-framework";

/** Non-secret configuration keys; values per stage are in `config/`. */
export const config = {
  greeting: configString({ default: "Hello" }),
  pageSize: configInteger({ default: 20 }),
  featureOn: configBoolean({ default: false }),
  tags: configStringList({ default: [] }),
};

/**
 * Secrets; values are set with `secrets set <name>`, never committed. `apiKey` is the compliance
 * test secret. `signingKey` is generated: `deploy` and `dev` write 32 random bytes when the stage
 * has no value, and never replace one.
 */
export const secrets = ["apiKey", { name: "signingKey", generate: { bytes: 32 } }] as const;

export type Secret = SecretNames<typeof secrets>;

/** The Hono environment every route module's handlers see. */
export type Env = AppEnv<typeof config, Secret>;

/** The `/api` router each route module registers on (the `Hono<Env>` that `routes` receives). */
export type Api = Parameters<AppDefinition<typeof config, Secret>["routes"]>[0];
