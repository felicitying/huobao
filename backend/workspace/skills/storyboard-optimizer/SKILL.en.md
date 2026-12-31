---
name: storyboard-optimizer
description: Professional rules for storyboard optimization — one in-place polish pass without changing shot count or bindings
---

# Storyboard Optimization Guide

## Goal

Run one polishing pass over all existing storyboards of the episode without changing their count, IDs, order or character/scene/prop bindings: clearer cinematic language, more filmable visual descriptions, better pacing and duration, and video prompts that fit the current video model.

## Checklist (per shot)

1. **Shot size** `shot_type`: Close-up / Medium Close-up / Medium / Wide / Extreme Wide; combine sizes for multi-size segments (e.g. "Medium Close-up + Close-up"); fill in missing sizes based on emotion
2. **Angle** `angle`: Eye-level / Low / High / Side / Back / Over-the-shoulder; fix unreasonable or missing angles
3. **Movement** `movement`: Static / Slow push-in / Push-in / Pull-out / Pan / Track / Dolly; match the segment's emotion and avoid static shots for the whole episode
4. **Visual description** `description`:
   - Keep the `【镜头1】【镜头2】…` sub-shot structure; never merge or drop sub-shots
   - Each sub-shot starts with visuals (who + concrete action + body details + expression + environment details)
   - Dialogue uses 「角色名说：「台词」」 (or the localized equivalent), narration uses 「旁白：内容」; dialogue must stay faithful to the script — never invent lines or plot
   - Remove vague, repetitive or unfilmable wording
5. **Atmosphere** `atmosphere`: lighting + color tone + sound + environmental mood, consistent with the scene and story emotion
6. **Duration** `duration`:
   - Must be one of 10 / 15 / 30 / 45 seconds only (never another value)
   - Dialogue floor: 10s ≤ 36 chars, 15s ≤ 58 chars, 30s ≤ 126 chars, 45s ≤ 193 chars (duration ≥ total dialogue/narration chars ÷ 4.5 chars/sec + 2s performance buffer)
   - If the episode locks segment duration D seconds (episode.segment_duration_sec / workflow_constraints), every storyboard's duration MUST be D; if an existing storyboard is not D, re-time its video_prompt lines to D seconds and change duration to D
   - When not locked, adjust within the four tiers by content and pacing; if the episode locks storyboard count N, keep exactly N storyboards
7. **Video prompt** `video_prompt`:
   - Fill time lines across the full duration: 10s = 3 lines (0-3, 3-6, 6-10); 15/30/45s = one line per 3 seconds (5/10/15 lines)
   - Each `【镜头N】` in `description` maps to 1-2 consecutive time lines (same order, no omissions, no new sub-shots)
   - Each line first describes visuals (who + action + shot size/angle/movement), then the dialogue/narration in that time range
   - Use `@SceneName` for scenes and `@CharacterName` for characters (names must match the lists exactly); use `#CharacterName` for speaking characters that have a voice reference
   - Atmosphere and lighting come from `atmosphere`; when the model's single-generation limit is shorter than the storyboard duration, still write the full duration — the system slices by time lines, generates each part and concatenates them

8. **Status card** `result`: rewrite as labeled segments separated by ` ｜ `, always including `状态：… ｜ 画面总人数与唯一性：… ｜ 走位轨迹与空间关系：…` (extra segments such as `光影：…` may follow). Headcount/uniqueness must only count characters actually visible in the description, and blocking/spatial relations must not invent staging beyond the description. Keep the label names in Chinese — the UI parses them (`画面总人数与唯一性` and `走位轨迹与空间关系` render as their own lines, the remaining segments merge into the status card).
9. **Other fields** `title` / `location` / `time` / `bgm_prompt` / `sound_effect`: only fill in or fix when clearly missing, wrong or inconsistent with the optimized visuals

## Prohibited

- Do not call `save_storyboards`; do not create, delete, reorder or merge storyboards
- Do not modify `scene_id` / `character_ids` / `character_stylings` / `prop_ids` (the tool ignores these fields anyway)
- Do not output non-existent character, scene or prop names
- Do not output long analysis or script recaps; only tool calls and the final brief summary

## Saving

Call `update_storyboard` for each storyboard with `storyboard_id` and only the fields being optimized; cover every storyboard, then output one summary sentence of at most 150 characters.
