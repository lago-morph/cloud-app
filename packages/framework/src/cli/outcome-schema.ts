/**
 * The command outcome schema (CLI-REQ-009; DEC-0950), embedded so the package needs no file from
 * `docs/`. A unit test keeps it identical to `docs/contracts/schemas/command-outcome.schema.json`,
 * and validates every outcome the commands print against it (`validateAgainstSchema`).
 */

export const OUTCOME_SCHEMA = {
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "command-outcome.schema.json",
  "title": "Command outcome",
  "description": "The one JSON object that deploy, remove, smoke, probe, secrets, verify and describe print on standard output with --json (CLI-REQ-009; DEC-0950, DEC-0951). Human text goes to standard error in that mode. Never holds a secret value (CLI-REQ-004). Owner: CLI. Behavior: docs/components/cli.md.",
  "type": "object",
  "required": [
    "schema",
    "command",
    "status",
    "exitCode"
  ],
  "additionalProperties": false,
  "properties": {
    "schema": {
      "enum": [
        "prototype-framework/command-outcome/1"
      ],
      "description": "This shape's identifier; a new major shape gets a new value."
    },
    "command": {
      "enum": [
        "deploy",
        "remove",
        "smoke",
        "probe",
        "secrets",
        "verify",
        "describe"
      ]
    },
    "status": {
      "enum": [
        "ok",
        "failed",
        "usage-error"
      ],
      "description": "ok: exit 0; failed: exit 1; usage-error: exit 2."
    },
    "exitCode": {
      "type": "integer",
      "description": "The process exit status (CLI-REQ-003)."
    },
    "target": {
      "type": "string"
    },
    "stage": {
      "type": "string"
    },
    "step": {
      "type": "string",
      "description": "The step that failed. deploy: build, preflight, databases, infrastructure, migrate, code, start, health. verify: the first failed check."
    },
    "reason": {
      "enum": [
        "usage",
        "failed",
        "proxy-bypass",
        "proxy-invalid",
        "interrupted",
        "build-failed",
        "missing-secrets",
        "missing-prerequisites",
        "migration-failed",
        "health-check-failed",
        "step-failed",
        "backup-failed",
        "leftovers",
        "not-test-stage",
        "no-repository",
        "uncommitted-changes",
        "no-dev-server",
        "not-deployed",
        "tests-failed",
        "no-tests",
        "evidence-failed",
        "unavailable",
        "checks-failed"
      ],
      "description": "Stable reason code of a failure (DEC-0951): never renamed or reused; new codes may be added. Present whenever status is not ok."
    },
    "message": {
      "type": "string",
      "description": "The failure's message as printed on standard error."
    },
    "missingSecrets": {
      "type": "array",
      "items": {
        "type": "string"
      },
      "description": "Names of the secrets the stage needs and does not have (deploy: reason missing-secrets or missing-prerequisites; secrets list)."
    },
    "resources": {
      "type": "array",
      "description": "deploy: the stage's resources after the deploy (Worker, R2 bucket, D1 database).",
      "items": {
        "type": "object",
        "required": [
          "kind",
          "name"
        ],
        "additionalProperties": false,
        "properties": {
          "kind": {
            "type": "string"
          },
          "name": {
            "type": "string"
          }
        }
      }
    },
    "publicOrigin": {
      "type": "string"
    },
    "stopped": {
      "type": "boolean",
      "description": "deploy: the stage is stopped after the deploy (recorded by stop, no --start)."
    },
    "generatedSecrets": {
      "type": "array",
      "items": {
        "type": "string"
      },
      "description": "deploy: the generated secrets this deploy wrote, by name; never a value."
    },
    "evidence": {
      "type": "string",
      "description": "smoke, probe: the evidence record's absolute path."
    },
    "logLocation": {
      "type": "string",
      "description": "smoke, probe: where the stage's log for the day is."
    },
    "tests": {
      "type": "object",
      "required": [
        "passed",
        "failed",
        "skipped"
      ],
      "additionalProperties": false,
      "properties": {
        "passed": {
          "type": "integer"
        },
        "failed": {
          "type": "integer"
        },
        "skipped": {
          "type": "integer"
        }
      }
    },
    "leftovers": {
      "type": "array",
      "items": {
        "type": "string"
      },
      "description": "remove: resources left behind, as '<kind> <name>'."
    },
    "backup": {
      "type": "string",
      "description": "remove: the production stage's backup location."
    },
    "secrets": {
      "type": "array",
      "description": "secrets list: each secret's state, never its value.",
      "items": {
        "type": "object",
        "required": [
          "name",
          "state",
          "kind"
        ],
        "additionalProperties": false,
        "properties": {
          "name": {
            "type": "string"
          },
          "state": {
            "enum": [
              "set",
              "missing"
            ]
          },
          "kind": {
            "enum": [
              "app",
              "generated",
              "framework"
            ],
            "description": "app: the owner sets it; generated: the app declares it generated; framework: the framework generates it."
          }
        }
      }
    },
    "secret": {
      "type": "object",
      "required": [
        "name",
        "location"
      ],
      "additionalProperties": false,
      "description": "secrets set: the name set and where it went; never the value.",
      "properties": {
        "name": {
          "type": "string"
        },
        "location": {
          "type": "string"
        }
      }
    },
    "failedSteps": {
      "type": "array",
      "items": {
        "type": "string"
      },
      "description": "verify: every check that failed."
    },
    "description": {
      "type": "object",
      "description": "describe: the stage's contract, present on success; its shape is stage-description.schema.json's description (DEC-0968)."
    }
  },
  "if": {
    "properties": {
      "status": {
        "enum": [
          "failed",
          "usage-error"
        ]
      }
    },
    "required": [
      "status"
    ]
  },
  "then": {
    "required": [
      "reason"
    ]
  }
} as const;
