/**
 * `probe --target <t> --stage <s>` (PL-30, G3 Q3-15 (a); cli.md `probe`; DEC-0910…DEC-0913): runs
 * the app's probe tests (`tests/probe/**`) against any stage, production included, or against the
 * running `dev` server (target `local`), and writes an evidence record like `smoke`.
 *
 * It is `smoke`'s runner (`stageTestCommand`, DEC-0912) with its own spec: the stage need not be a
 * test stage; the tests reach it through `connectProbeStage()` (`src/testing/probe.ts`), whose
 * client sends only `GET` and `HEAD`, signed out, so the probe observes and changes nothing it can
 * prevent. No mock sign-in is used, so DEC-0052 (no mock on production stages) is unaffected.
 * The probe is not the smoke test: it changes no claim that an app works on a cloud (hard rule 4).
 */
import { PROBE_CONNECTION_ENV } from "../../testing/probe.js";
import type { Command } from "../io.js";
import { stageTestBinding, stageTestCommand, type SmokeDeps, type StageTestSpec } from "./smoke.js";

/** The probe tests (cli.md §2 "App layout"), within the PAR-116 glob, so they also run under `verify`. */
export const PROBE_GLOB = "tests/probe/**/*.test.ts";

export const PROBE_SPEC: StageTestSpec = {
  name: "probe",
  glob: PROBE_GLOB,
  testStagesOnly: false,
  provide: "prototypeFrameworkProbe",
  connectionEnv: PROBE_CONNECTION_ENV,
  note: "observe only: GET and HEAD, signed out",
};

export function probeCommand(deps: SmokeDeps): Command {
  return stageTestCommand(deps, PROBE_SPEC);
}

/** `probe` bound to the real recorded origins, app loader, git, Vitest and evidence writer. */
export function probeBinding(): Promise<Command> {
  return stageTestBinding(PROBE_SPEC);
}
