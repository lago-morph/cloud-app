# Scheduled jobs

Read this when work must run on its own at set times with no request: a nightly refresh, a clean-up, a reminder, a digest.

## Declaring a job

Add `schedules` to `defineApp`: each job has a name, a cron and a handler.

```ts
export const app = defineApp({
  name: "notes",
  config, secrets, tables, routes,
  schedules: {
    refreshFeed: {
      cron: "0 6 * * *", // every day at 06:00 UTC
      run: async (job) => {
        const items = await fetchFeed(await job.secrets.get("feedKey"));
        await job.sql.insert(feedItems).values(items);
        job.log.write("feed", "info", `stored ${items.length} items`);
      },
    },
  },
});
```

- **Name:** lowerCamelCase, a letter first, at most 40 characters (PAR-520).
- **Cron:** five fields separated by single spaces, always **UTC**: minute (0-59), hour (0-23), day of month (1-31, also `L`, `W`), month (1-12 or `JAN`-`DEC`), day of week (1-7 or `SUN`-`SAT`, **1 = Sunday**, not 0; also `L`, `#`). Each field takes `*`, a value, a range `a-b`, a step `/n` or a list `a,b`. No `@daily` shortcuts. Prefer day names (`MON-FRI`) to numbers; names may be in any case and are deployed in upper case. The build rejects anything else and names the field.
- Keep handlers in `src/server/` like route code; the same hard rules apply.

## What the handler gets

`job` has the same services as a request handler, `job.sql`, `job.kv`, `job.files`, `job.config`, `job.secrets`, `job.log` and `job.clock` (the app's clock: real time on a deployed stage, `TestApp.clock` in tests), plus `job.deployment`, `job.name`, `job.runId` and `job.scheduledTime` (a `Date`). There is **no user**: no one is signed in, so nothing in a job may depend on `c.var.user` or access levels. A job reads and writes the same data as the app's routes.

## Failures and logs

- Every log entry of a run carries its run ID as `requestId` ([log.md](log.md)). A run that succeeds adds no entry of its own: write one if you need to see each run.
- A job that throws (or rejects) is logged by the framework as one `error` entry, `schedule <name> failed with <code>` and the stack. Nothing else happens: the job is not retried and its next run is at its next scheduled time. Throw `FrameworkError` only with the CORE-REQ-007 codes, as in routes.
- Jobs sharing one cron run one after another; one failing does not stop the others.

## Per-stage crons

By default every deployed stage runs each job on its declared cron. A stage's values file can replace a job's cron or turn the job off, in `framework.schedules` ([configuration.md](configuration.md)):

```json
{ "values": {}, "framework": { "schedules": { "refreshFeed": "*/10 * * * *", "sendDigest": "off" } } }
```

Test stages (`config/cloudflare/test.json`) often run a job more often, to see it work, or turn it off. A name the app does not declare fails the build. `deploy` creates one Cloudflare Cron Trigger per distinct cron of the stage; a cron left off the stage, or `remove`, deletes it.

## Running a job yourself

- **Locally**, jobs never run on their cron. With `npm run dev` running, `npm run run-schedule -- <name>` runs one job now in the dev server, on the local data. It prints the run ID; exit 1 means the job failed (the error entry is in `.logs/`), exit 2 an unknown name.
- **In tests**, `await t.runSchedule("<name>")` runs it in the test app and resolves to `{ name, runId, outcome, code? }`; `outcome` is `"failed"` when the job threw, with its error entry in `t.logs()`. `setUnavailable` and the test clock apply (`scheduledTime` defaults to `t.clock.now()`). Test each job like a route: its effect through the API, its failure, and an unavailable capability ([testing.md](testing.md)).
- **On a deployed stage**, a job runs only on its cron. There is no trigger and no test-only shortcut there.

## Limits

- Times are UTC; there is no time zone setting. Cloudflare's resolution is one minute.
- A run that was missed (the stage was down, the trigger was still being created) is not caught up later. A new or changed cron can take up to 15 minutes to start firing.
- Cloudflare may, rarely, run an event twice; write jobs so that running twice does no harm (for example, upsert by a key instead of inserting).
- A run may use up to 15 minutes of wall time, but its **CPU** time is limited much more: 10 ms per run on the free Workers plan (on paid, 30 s by default for crons more often than hourly, 15 minutes for hourly or rarer). On the free plan keep a job to a few quick reads and writes; split long work into smaller runs.
- An account has at most 5 Cron Triggers on the free Workers plan (1,000 on paid), shared by every stage of every app: one per distinct cron per stage.
- `stop` turns off a stage's address only; its jobs keep running, and `stop` lists them in a warning. To stop them, set them to `"off"` for that stage and deploy.

## Examples

- [examples/schedules.md](../examples/schedules.md): the reference app's jobs, its per-stage crons and its tests.

## Stopping condition

Stop reading when each job has a valid UTC cron, does not depend on a user, is safe to run twice, has tests through `runSchedule` for its effect and its failure, each stage's crons are what you want, and `npm run verify` passes.
