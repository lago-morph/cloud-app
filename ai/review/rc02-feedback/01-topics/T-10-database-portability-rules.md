# T-10 Database and portability rules

- **Topic ID:** T-10
- **Source IDs:** SRC-27 (F27), SRC-36 (F36), SRC-63 (FF retrospective item 9)
- **Framework area:** hard rules (assumed; the area list has no database value, see Questions)
- **Related topics:** T-28 (F27 and F36 are also positives)

## Merged content

Primary:
- "The portability lint passed my ~1,500 lines of server code on the first run. No `as` casts, no
  `any`, no raw SQL, and `onConflictDoNothing` / `onConflictDoUpdate` with composite targets were
  accepted. The rules were clear enough from the references that I didn't trip any. Positive."
  (SRC-27)
- "A live 3 MB Sessionize import ran fine inside the Worker (parse + merge + 857 inserts in one
  `atomic`) … I was worried about CPU limits and D1 statement sizes; neither bit." (SRC-36)
- Retrospective item 9 (sql-and-migrations.md): "Each rule is defensible for portability, and the
  lint caught nothing in my code (F27), but together they shaped the schema more than the domain
  did":
  - `id()` must be a UUID, so every natural key (feed session id, username) became a separate
    unique text column;
  - no JSON type;
  - no raw SQL;
  - a 256 KiB result cap, so lists are paginated;
  - 100 bound parameters per statement, so inserts are chunked;
  - `atomic` steps can't read. (SRC-63)

## Forced compromise (illustrative example)

- Natural keys (feed session id, username) became separate unique text columns beside a UUID
  `id()`; lists are paginated and inserts chunked (SRC-63).

## Questions and assumptions

- The framework-area list has no database value. Assumed "hard rules" (portability rules enforced
  by lint). Commented on G1 (`ca-qoi`), topic-list.md Q1.
