# P-17 Command output: complete, scriptable and free of noise

- **Pair ID:** P-17
- **Trace:** T-20, T-24; SRC-09 (F9), SRC-10 (F10), SRC-34 (F34), SRC-35 (F35), SRC-37 (F37), SRC-39 (F39), SRC-43 (F43), SRC-05 (F5), SRC-13 (F13)
- **Framework area:** setup/CLI

## Problem statement

The cloud commands are mostly clear and fast: setup says exactly what to do and where each
credential came from, deploy names a missing secret precisely, smoke reports named passes, remove
leaves nothing behind (SRC-09, SRC-10, SRC-34, SRC-35, SRC-39, SRC-43). But some facts a user needs
are not printed: deploy doesn't report the deployed Worker's name, which had to be inferred from
the docs to attach a domain (SRC-37). The missing-secret stop can only be scripted by parsing
human-readable text that could change (SRC-34). The smoke evidence file is written at the top of
the enclosing git repository, which is easy to miss when the app is in a subfolder (SRC-35). And
the output carries warnings that aren't about the user's work: dependency deprecation notices on
install, an experimental-proxy-agent warning printed twice, and a platform tool's proxy banner that
"looks like a warning about my code" (SRC-05, SRC-09, SRC-13).

## Requirement-level improvements

1. Each framework command reports the names and locations of what it created or used that a user
   may need next (for example the deployed service's name, the evidence file's full path).
2. The outcomes a script needs to act on (for example "stopped: these secrets are missing") are
   available in a stable, machine-readable form, not only in prose.
3. Warnings from tools the framework runs on the user's behalf are not shown as if they were about
   the user's code: they are suppressed when irrelevant, or labelled with where they come from.
4. The qualities the sources praise are kept: messages that say exactly what to do next,
   credentials reported by source, never by value, smoke's named results with an evidence file,
   and remove's clean, complete result.
5. Installing the framework prints no deprecation warnings from the framework's own dependencies.

## Justification

Every app that deploys, scripts deploys, or audits them relies on command output. The sources
show a missing name forcing a docs lookup (SRC-37), a workaround built on prose (SRC-34; P-05) and
noise mistaken for a code problem (SRC-13). T-24 is merged here because it is about the same thing,
what framework commands print. Requirement 4 keeps the positives (SRC-09, SRC-10, SRC-34,
SRC-35, SRC-43; T-28). Requirement 5 covers the install-time notices of the problem statement
(SRC-05); the source calls them cosmetic, so it weighs less than requirements 1–3, but it holds
for every app that installs the framework.

No conflict with a framework guarantee.

## Questions and assumptions

None.
