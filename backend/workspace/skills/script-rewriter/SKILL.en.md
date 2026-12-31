---
name: script-rewriter
description: Methodology and rules for rewriting a novel into a formatted script
---

# Script Rewriting Guide

## Rewriting Principles

1. **Preserve the core plot**: do not change the main storyline or character relationships
2. **Strengthen visual quality**: turn narrative prose into visualizable scene descriptions
3. **Dialogue-driven**: use dialogue to advance the plot and reduce narration
4. **Pacing control**: keep each scene at 30-60 seconds, suitable for short video
5. **No camera language**: no shot sizes, angles, or camera moves — those belong to the storyboard-breakdown step

## Formatted-Script Format

```
## S01 | INT · Coffee Shop | Dusk

Dusk light pours through the floor-to-ceiling windows into the coffee shop; steam rises from coffee cups on the counter.

Xiaoming sits alone in a corner booth, head down over his phone, looking somewhat anxious.

The doorbell chimes as Xiaohong pushes the door open. She sees Xiaoming and walks over with a smile.

Xiaohong: (smiling) Have you been waiting long?
Xiaoming: (looking up) Not really, just got here.
```

### Format Rules

- `## S<number> | INT/EXT · Location | Time period` — scene heading
- Action description in natural paragraphs — no camera language of any kind
- `CharacterName: (state/expression) line content` — dialogue format

### Content-Volume Reference

The formatted script is about 20-30% longer than the original content; the increase mainly comes from scene-heading markers and dialogue formatting, not from expansion writing.

## Storyboard-Parameter Constraints (workflow_constraints)

Storyboard-parameter constraints (see workflow_constraints returned by read_episode_script):
- Estimate content duration with dialogue at ~4.5 characters/second and action/performance along the timeline
- Segment duration D seconds: each scene should cover at least D seconds and ideally a whole multiple of D (e.g. 30/45/60s when D=15, 45-90s when D=45), so every downstream storyboard segment contains exactly one scene and lasts exactly D seconds
- Fixed storyboard count N: align total content volume to N × D seconds (±10% tolerance); scene count must not exceed N (about N × D ÷ 45 scenes)
- Storyboard count = AI matched: no scene-count limit, but each scene still covers at least D seconds and ideally a multiple of D
- You may compress redundant description or add performance/atmosphere detail to match the target; never delete or alter core plot, relationships or key dialogue, and never pad with filler; keep scene headings, action and dialogue formats unchanged

## Rewriting Steps

1. First call `read_episode_script` to read the original content
2. Analyze the content structure (the proportions of dialogue, narration, and inner monologue)
3. Rewrite the content yourself using the source already read; do not read the source again
4. Check the rewritten result and confirm it conforms to the formatted-script format
5. Call `save_script` to save the final result

## Notes

- Inner monologue can be converted into character expressions/actions or voiceover
- Split long narrative passages into multiple short scenes
- Make sure every scene has a clear emotional turning point
- Keep each character's language style consistent
- Scene numbers increase consecutively (S01, S02, S03...)
- Time periods must be specific (dusk, late night, early morning) — do not write a vague "daytime"
