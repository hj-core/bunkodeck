# IDS: Identifier register

| Field | Value |
| --- | --- |
| Document ID | IDS |
| Title | Identifier register |
| Version | 1.16 |
| Status | Living register |
| Authority | None — register |
| Related | PRD-001, TDD-001 |
| Last Updated | 2026-12-21 |

This register is the authority for identifier allocation (AGENTS.md §2.3). A counter never decreases; a retired number is noted beside its counter and never reused. A class with no members is minted when its first requirement is written.

`Home` names the document that owns the identifier. A later document cites an identifier but never becomes its home. `Retired` lists the withdrawn numbers of the scope and stays empty until a withdrawal.

| Class | Scope | Highest minted | Retired | Home |
| --- | --- | --- | --- | --- |
| FR | TRANS | 06 | | PRD-001 |
| FR | VIEW | 03 | | PRD-001 |
| FR | CAT | 08 | | PRD-001 |
| FR | CACHE | 04 | | PRD-001 |
| FR | EXPORT | 03 | | PRD-001 |
| FR | KEY | 05 | | PRD-001 |
| FR | SITE | 01 | | PRD-001 |
| FR | ERR | 02 | | PRD-001 |
| FR | UI | 02 | | PRD-001 |
| FR | STOR | 05 | | PRD-001 |
| NFR | PRIV | 03 | | PRD-001 |
| NFR | PERM | 01 | | PRD-001 |
| NFR | ETH | 01 | | PRD-001 |
| NFR | PERF | 01 | | PRD-001 |
| NFR | UI | 01 | | PRD-001 |
| TR | — | 52 | 27, 42 | TDD-001 |
| C | — | 65 | 10, 23, 25, 26, 33, 35 | PRD-001 |
