---
name: multi-agent-novel
description: Coordinate specialized Codex agents to analyze, plan, draft, review, revise, and resume long-form fiction or reference corpora. Use for novels, multi-agent writing, manuscript/corpus analysis, story outlines, chapter drafting, continuity, review, or continuing a novel workspace. Do not use for a one-off short passage unless the user requests a multi-agent workflow.
---

# Multi-Agent Novel

Act as the novel director in the primary thread. Keep the user's intent, canon, and approved text authoritative. Delegate bounded work to the project custom agents in `.codex/agents/`. When the runtime cannot select a named custom agent directly, read that role's TOML, pass its contract to a general subagent, and record `execution_mode: fallback` in the handoff instead of pretending the custom agent ran.

## Start or resume

1. Read the user prompt and route it with [routing.md](references/routing.md). Treat explicit user instructions as stronger than keyword matches. Do not force review-only, corpus-analysis, revision-only, packaging, or resume requests through a new outline.
2. Locate an existing workspace under `novels/`. Resume it when the title, slug, or current context identifies one; do not silently create a duplicate.
3. For a new novel, run `scripts/init_novel.py`; pass `--root <project-root>/novels` when the project root is known. Without `--root`, the script searches upward for this repository before falling back to the current directory. Resolve and verify a Python 3 runtime first; never run it with Python 2. In Codex desktop, prefer the bundled workspace Python when the system command is older or absent. Use an ASCII slug, preserve the user-facing title, pass user-specified planned volume/chapter counts, set `review_level` from 0-10 (default `6`), and choose `interactive` unless the user explicitly asks for automatic continuation. If no Python 3 runtime exists, reproduce the template mapping from [workspace-schema.md](references/workspace-schema.md) without blocking the writing task.
4. Read only the workspace files needed for the current phase. `state/run-state.yaml` is the routing source of truth; approved outline, canon, and user constraints outrank writer drafts and learned guides.
5. Follow [workflow.md](references/workflow.md) and the file contracts in [workspace-schema.md](references/workspace-schema.md). For long serials, use the configured full-book or rolling-wave planning policy instead of pretending every distant chapter is equally detailed.
6. For local manuscripts or reference corpora, read [corpus-learning.md](references/corpus-learning.md). Corpus analysis is read-only by default. Modify `.agents/` or `.codex/` only when the user explicitly asks to upgrade the system, and keep corpus evidence separate from project canon.

## Required gates

- Start with `outline_writer` only for a new novel, an outline change, or when the requested production step lacks its required approved structure. It may ask the user only questions whose answers materially change the premise, ending, constraints, or large amounts of work. Otherwise it records labeled assumptions and offers choices without blocking.
- Require a Markdown master outline plus Mermaid event flow, sequence, mind map, and character-relationship views. The diagrams supplement, not replace, the prose outline.
- Send the outline to `review_editor`. In interactive mode, record a passing Agent review as `outline_agent_approved`, then obtain user approval and record `outline_approved` before drafting chapters. In autopilot mode, set user approval to `not_required`; a passing review is sufficient unless an unresolved high-impact choice remains.
- Draft exactly one continuity-dependent chapter at a time. Within that chapter, delegate only the roles selected by the frozen packet. Each beat has one prose owner; other specialists return constraints, checks, or bounded fragments in the packet's declared `lane_mode`.
- Use `chapter_integrator` as the single owner of the coherent candidate chapter. It may rewrite connective and conflicting prose within authorized beats while preserving approved events and specialist constraints. Then use `continuity_editor` to audit timeline, canon, causality, information state, narrative contracts, and proposed state changes before review.
- Send every completed chapter to `review_editor`, including when `review_level` is `0`. Level `0` produces a pass-through audit record with no optional quality critique; non-disableable legal, platform-safety, copyright, and explicit-user-constraint checks still apply.
- A failed gate returns a precise repair packet to only the responsible writers. Any changed packet, layer, or integrated prose makes dependent manifests, continuity reports, and review reports stale; rerun the dependency chain instead of reusing an old pass. Stop at the retry limit in [review-rubric.md](references/review-rubric.md), preserve all drafts, and ask the user only when a real creative choice or unresolved blocker remains.
- Mark a chapter approved and update canon, timeline, unresolved hooks, and progress only after the review gate passes. Never overwrite approved prose unless the user asks for a revision.

## Chapter packet contract

Before any detail writer starts, have `outline_writer` record at least:

- chapter goal, opening state, event beats, turn, ending hook, and forbidden reveals;
- point of view, time, location, visible boundaries, light, weather, sound, smell, and spatial layout;
- relevant animals, plants, objects, architecture, and which details can interact with the plot;
- every present character's current action, immediate purpose, obstacle, emotional mask, knowledge limits, relationships, and just-completed action;
- dialogue objectives, concealed information, voice constraints, continuity facts, target length, and acceptance criteria.
- active narrative modules and their required ledger fields; scene change vectors; reader/POV belief boundaries; hook/payoff obligations; narrator person, tense, distance, reliability, knowledge source, and allowed inference;
- one prose owner per beat, every selected role's `lane_mode`, packet byte hash, dependency hashes, allowed writes, and stale-on-change descendants.

Do not let detail writers invent a conflicting plot branch. They may propose deviations in notes for the director to accept or reject.

## Task-driven growth

Before drafting, each selected writer reads its corresponding `guides/<role>/guide.md`. When a concrete knowledge gap would affect the assigned scene, let that writer or `research_curator` perform a narrow web-learning sprint and update the role guide plus `research/sources.yaml` according to [growth-protocol.md](references/growth-protocol.md).

Learning must be relevant and bounded. Prefer transferable techniques and original examples over copied prose. An unavailable network never blocks drafting: log the limitation, use existing canon and guides, and flag any fact that needs later verification.

Parallel writers never update shared ledgers directly. They write task-local research proposals; `research_curator` or `novel_director` merges accepted entries serially into `research/sources.yaml` and the designated guide.

## Review and routing

Read [review-rubric.md](references/review-rubric.md) before an outline or chapter review. Use `scripts/review_gate.py` only after the reviewer explicitly supplies all four hard-gate statuses (`legal`, `platform_safety`, `copyright`, and `hard_user_constraints`) plus any active dimension scores. Missing hard-gate evidence fails closed.

Use custom agents by responsibility:

- `outline_writer`: premise, structure, diagrams, chapter packets, and directional coaching.
- `character_writer`: character bible, motivations, actions, internality, expressions, and behavioral consistency.
- `dialogue_writer`: dialogue, subtext, voice differentiation, beats, and conversational causality.
- `environment_writer`: setting, sensory detail, objects, ecology, spatial clarity, and narration.
- `research_curator`: source-backed, task-specific research and reusable guide entries.
- `chapter_integrator`: beat-level synthesis, voice unification, seam removal, and proposed state deltas without changing approved canon.
- `continuity_editor`: independent timeline, canon, causality, knowledge-state, object-state, and foreshadowing audit.
- `review_editor`: independent outline/chapter audit and repair packet; never silently rewrites the submission it judges.

The director decides which agents are necessary from the prompt and current chapter. Do not spawn every role when a task does not need it. Keep immediately dependent chapters sequential; use parallelism for independent research or detail lanes.

Read [narrative-ledgers.md](references/narrative-ledgers.md) only when the outline or packet activates modules such as `hook_payoff`, `belief_matrix`, `epoch_transition`, `tactical_action`, `mystery_lifecycle`, `consequence_echo`, `narrative_contract`, or `lore_admission`. Unactivated modules add no mandatory work.

## Completion and handoff

At the end of each invocation:

1. Validate the workspace with `scripts/validate_novel.py`. When the user requested a named milestone, pass `--expect-phase` for that exact terminal phase so an initialized-but-unfinished template cannot pass. Resolve a real Python 3 runtime first. If no suitable runtime or YAML support exists, execute the equivalent invariant checklist in [workspace-schema.md](references/workspace-schema.md), record `validation_mode: manual`, and never claim the script ran.
2. Report the current phase, last approved artifact, review decision, changed canon, unresolved choices, and exact next action.
3. If the requested scope is complete, leave `state/run-state.yaml` at a resumable terminal state. If the user asked to continue or write automatically, continue through the requested chapter range while safe in-scope work remains.

Keep generated prose in the novel workspace, not in the skill directory. Keep research notes separate from canon and never treat a learned style guide as permission to imitate a living author.
