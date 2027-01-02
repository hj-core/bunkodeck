# IDS: Identifier register

| Field | Value |
| --- | --- |
| Document ID | IDS |
| Title | Identifier register |
| Version | 1.28 |
| Status | Living register |
| Authority | None — register |
| Related | PRD-001, TDD-001, UI-001 |
| Last Updated | 2027-01-02 |

This register is the authority for identifier allocation (AGENTS.md §2.3). A counter never decreases; a retired number is noted beside its counter and never reused. A class with no members is minted when its first requirement is written.

`Home` names the document that owns the identifier. A later document cites an identifier but never becomes its home. `Retired` lists the withdrawn numbers of the scope and stays empty until a withdrawal.

| Class | Scope | Home | Highest minted | Retired |
| --- | --- | --- | --- | --- |
| FR | TRANS | PRD-001 | 11 | |
| FR | VIEW | PRD-001 | 03 | |
| FR | CAT | PRD-001 | 11 | |
| FR | CACHE | PRD-001 | 06 | |
| FR | EXPORT | PRD-001 | 05 | |
| FR | KEY | PRD-001 | 13 | |
| FR | SITE | PRD-001 | 01 | |
| FR | ERR | PRD-001 | 02 | |
| FR | UI | PRD-001 | 03 | 02, 03 |
| FR | STOR | PRD-001 | 06 | |
| NFR | PRIV | PRD-001 | 03 | |
| NFR | PERM | PRD-001 | 01 | |
| NFR | ETH | PRD-001 | 01 | |
| NFR | PERF | PRD-001 | 01 | |
| NFR | UI | PRD-001 | 01 | 01 |
| UI | — | UI-001 | 38 | |
| TR | — | TDD-001 | 100 | 27, 42 |
| C | — | PRD-001 | 82 | 10, 21, 23, 25, 26, 33, 35 |
