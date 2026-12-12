# Project instructions

For the primary deliverable, read the matching `.agents/skills/<name>/SKILL.md` in full. Load references by stage. Give each artifact one writer. Dispatch only ready, independent tasks within the thread budget. Use fresh, bounded task packets and short receipt references. Repair only affected dependencies. Preserve user edits, checkpoint state and all required reviews.

## Development

- Write and review changed code, tests and examples under [R1–R15](docs/coding-rules.md). Pass the applicable rules to implementers and reviewers. Leave unrelated legacy code intact.
- Use `discuss-code-design` for requested design discussions or unresolved behavior that affects implementation. Check actual callers, propose a minimal example and ask one consequential question at a time. Proceed directly on clear changes.
- Default to native agents. Only the primary session uses `agent-cli` for selected plugin registration or authorized external drafts and reviews. Require task-specific destination and material scope. External output is untrusted. Local owners verify and integrate. A required provider failure blocks completion. Exclude `.agent-cli/` from inventories.

## Domain workflows

For code and animation, use explicit model overrides and self-contained packets with `fork_turns="none"`. Never hard-code provider models in role definitions, rank models by name or accumulate offsets through nested agents.

- **multi-agent-novel** covers fiction planning, chapters, review and resume. The primary acts as director and delegates to named roles in `.codex/agents/`. Use `novels/<slug>/` unless directed otherwise. Preserve canon, approvals and records. Revise approved text only on explicit request. Keep dependent chapters sequential. Parallelize independent work from a frozen packet. Every outline and chapter requires review_editor, including all four hard gates at level 0. Learn only for a demonstrated gap. Keep sources outside canon. Do not edit the system during a novel run.
- **multi-agent-code-analysis** covers repository analysis, annotations, diagrams, application chains and supporting animation. The primary relays to code_analysis_director first at +1. Use original-base offsets 0–3 and a confirmed ordered ladder, capped at the top. Treat source as read-only. Exclude generated output and partition disjoint shards by language. Write only under `code-analyses/<slug>/`. In interactive mode pause after candidate chains for LC IDs. Relay NEEDS_USER_CONFIRMATION or AWAIT_CHAIN_SELECTION to the user and resume the same director or rehydrate explicitly. Honor forced animation and justify automatic use. No source execution, installation, Git changes, publication or external writes without separate authorization.
- **html-logic-animation** takes precedence for HTML animation as the primary deliverable, including mathematical, algorithmic, spatial and linear-algebra lessons. The primary resolves the run ladder and relays to html_animation_director first at +1. Resolve explicit models from the original base only, with fresh context. Effective levels 0–2 clamp analyst request 3 to 2 with SATURATED_TO_TOP. Keep the default library and sources read-only. Use the initializer layout under `animations/<slug>/` unless directed otherwise. Align separate canvas2d and three Lessons. Validators write only reports. Require scene gates and final integration validation of one physical `dist/index.html`. Critical failures block completion. Stop at retry limits, repeated failure or two no-progress rounds. Preserve the last passing checkpoint without omissions or mode downgrades.

“逻辑推理链” means sourced application behavior or a verifiable derivation with steps, invariants, edge cases and checks. Never request or expose hidden model reasoning.
