/**
 * The stage description schema of `describe --json` (PL-31; DEC-0968), embedded so the package needs
 * no file from `docs/`. A unit test keeps it identical to
 * `docs/contracts/schemas/stage-description.schema.json`; `validateAgainstSchema` checks outputs against it.
 */

export const DESCRIBE_SCHEMA = {
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "stage-description.schema.json",
  "title": "Stage description (describe --json)",
  "description": "The one JSON object describe --json prints on standard output (PL-31; DEC-0966, DEC-0968): the command outcome's fields (command-outcome.schema.json, CLI-REQ-009) and, on success, the stage's description. Human text goes to standard error in that mode. Built from the app's code, the stage's values file and this checkout's records; describe sends no request. Never holds a secret value, a token or a credential: secrets appear by name, kind and state only (CLI-REQ-004). Owner: CLI. Behavior: docs/components/cli.md.",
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
      "description": "The command outcome's shape identifier (command-outcome.schema.json)."
    },
    "command": {
      "enum": [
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
    "reason": {
      "enum": [
        "usage",
        "failed",
        "build-failed",
        "proxy-invalid",
        "interrupted"
      ],
      "description": "Stable reason code of a failure (DEC-0951's codes): usage, a command-line mistake; build-failed, the app or the stage's values file fails the build's checks; proxy-invalid, the declared proxy is invalid (nothing ran); interrupted, a signal ended the command; failed, anything else. Present whenever status is not ok."
    },
    "message": {
      "type": "string",
      "description": "The failure's first line as printed on standard error."
    },
    "description": {
      "type": "object",
      "description": "The stage's contract. Present when status is ok.",
      "required": [
        "app",
        "target",
        "stage",
        "stageKind",
        "auth",
        "reservedPaths",
        "frameworkRoutes",
        "routes",
        "fallback",
        "headers",
        "schedules",
        "secrets",
        "notes"
      ],
      "additionalProperties": false,
      "properties": {
        "app": {
          "type": "string"
        },
        "target": {
          "enum": [
            "local",
            "cloudflare"
          ]
        },
        "stage": {
          "type": "string"
        },
        "stageKind": {
          "enum": [
            "local",
            "test",
            "production"
          ],
          "description": "test: a stage whose name starts with test-, which has the mock sign-in; production: any other cloud stage."
        },
        "publicOrigin": {
          "type": "string",
          "description": "The stage's public origin; absent when this checkout cannot know it (no running dev server, no recorded deploy and no declared custom domain)."
        },
        "originSource": {
          "enum": [
            "dev-server",
            "deploy-record",
            "values-file"
          ],
          "description": "Where publicOrigin comes from: the running dev server's record, the last deploy from this checkout, or the canonical custom domain of the values file (not deployed from this checkout)."
        },
        "domains": {
          "type": "object",
          "description": "The stage's custom domains from its values file (framework.domains).",
          "required": [
            "hostnames",
            "canonical"
          ],
          "additionalProperties": false,
          "properties": {
            "hostnames": {
              "type": "array",
              "items": {
                "type": "string"
              }
            },
            "canonical": {
              "type": "string"
            }
          }
        },
        "auth": {
          "enum": [
            "cloudflare",
            "app",
            "none"
          ],
          "description": "The app's sign-in mode (AUTH-REQ-011)."
        },
        "reservedPaths": {
          "type": "array",
          "items": {
            "type": "string"
          },
          "description": "Path prefixes the framework keeps for its own routes, as /prefix/*."
        },
        "frameworkRoutes": {
          "type": "array",
          "description": "The framework's own routes on this stage.",
          "items": {
            "type": "object",
            "required": [
              "method",
              "path"
            ],
            "additionalProperties": false,
            "properties": {
              "method": {
                "type": "string"
              },
              "path": {
                "type": "string"
              }
            }
          }
        },
        "routes": {
          "type": "array",
          "description": "The app's routes, read from its code at build time: api routes under /api, page routes elsewhere. A GET route also answers HEAD.",
          "items": {
            "type": "object",
            "required": [
              "method",
              "path",
              "kind"
            ],
            "additionalProperties": false,
            "properties": {
              "method": {
                "type": "string"
              },
              "path": {
                "type": "string"
              },
              "kind": {
                "enum": [
                  "api",
                  "page"
                ]
              }
            }
          }
        },
        "fallback": {
          "type": "object",
          "description": "Which unclaimed paths outside /api get the client page: navigations (GET or HEAD, Accept lists text/html, no file extension) plus include, less exclude; off: none.",
          "required": [
            "mode",
            "include",
            "exclude"
          ],
          "additionalProperties": false,
          "properties": {
            "mode": {
              "enum": [
                "navigations",
                "off"
              ]
            },
            "include": {
              "type": "array",
              "items": {
                "type": "string"
              }
            },
            "exclude": {
              "type": "array",
              "items": {
                "type": "string"
              }
            }
          }
        },
        "headers": {
          "type": "object",
          "description": "Headers on every response unless the route sets its own: the framework's defaults, then the app's headers option by path pattern in its order.",
          "required": [
            "csp",
            "defaults",
            "app"
          ],
          "additionalProperties": false,
          "properties": {
            "csp": {
              "enum": [
                "report-only",
                "enforced"
              ],
              "description": "Whether the default policy is sent as Content-Security-Policy-Report-Only or enforced."
            },
            "defaults": {
              "type": "array",
              "items": {
                "type": "object",
                "required": [
                  "name",
                  "value"
                ],
                "additionalProperties": false,
                "properties": {
                  "name": {
                    "type": "string"
                  },
                  "value": {
                    "type": "string"
                  }
                }
              }
            },
            "app": {
              "type": "array",
              "items": {
                "type": "object",
                "required": [
                  "pattern",
                  "set",
                  "removed"
                ],
                "additionalProperties": false,
                "properties": {
                  "pattern": {
                    "type": "string"
                  },
                  "set": {
                    "type": "array",
                    "items": {
                      "type": "object",
                      "required": [
                        "name",
                        "value"
                      ],
                      "additionalProperties": false,
                      "properties": {
                        "name": {
                          "type": "string"
                        },
                        "value": {
                          "type": "string"
                        }
                      }
                    }
                  },
                  "removed": {
                    "type": "array",
                    "items": {
                      "type": "string"
                    }
                  }
                }
              }
            }
          }
        },
        "schedules": {
          "type": "array",
          "description": "The app's scheduled jobs on this stage (CORE-REQ-010).",
          "items": {
            "type": "object",
            "required": [
              "name",
              "cron",
              "state"
            ],
            "additionalProperties": false,
            "properties": {
              "name": {
                "type": "string"
              },
              "cron": {
                "type": "string",
                "description": "The stage's cron (its values file's override, else the declared one); for an off job, the declared one."
              },
              "state": {
                "enum": [
                  "on",
                  "off",
                  "on-demand"
                ],
                "description": "on-demand: locally a job runs only when triggered (run-schedule)."
              }
            }
          }
        },
        "secrets": {
          "type": "array",
          "description": "The secrets the stage needs, by name: never a value.",
          "items": {
            "type": "object",
            "required": [
              "name",
              "kind",
              "state"
            ],
            "additionalProperties": false,
            "properties": {
              "name": {
                "type": "string"
              },
              "kind": {
                "enum": [
                  "app",
                  "generated",
                  "framework"
                ],
                "description": "app: the owner sets it; generated: the app declares it generated; framework: the framework generates it."
              },
              "state": {
                "enum": [
                  "set",
                  "missing",
                  "not-checked"
                ],
                "description": "not-checked: a cloud stage's secrets are on the platform, which describe does not ask; secrets list does."
              }
            }
          }
        },
        "notes": {
          "type": "array",
          "items": {
            "type": "string"
          },
          "description": "What the description could not know, and what to do about it."
        }
      }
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
