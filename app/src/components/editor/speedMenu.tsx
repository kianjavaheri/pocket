import * as E from '@shared/edit';

import { SpeedControls } from '@/components/Speed';
import { ui } from '@/stores/ui';
import { sourceOf } from './sources';
import { setSpeed, useEditor } from './store';

/** What the slider shows for these clips: that of the first one. The tempo only when it's the only file. */
export function useSpeedOf(ids: string[]) {
  const edit = useEditor((s) => s.edit);
  const clips = edit.clips.filter((c) => ids.includes(c.id));
  const [c] = clips;
  const timed = c && clips.every((x) => x.src === c.src) ? sourceOf(c.src).timed : null;
  return { speed: c ? E.speedOf(c) : 1, keepPitch: clips.some((x) => x.keepPitch), bpm: timed?.bars?.bpm ?? timed?.bpm };
}

let keep = false;
function ClipSpeed({ ids }: { ids: string[] }) {
  const { speed, keepPitch, bpm } = useSpeedOf(ids);
  return (
    <SpeedControls
      speed={speed}
      // (At 1× there's nothing to keep on the clip: then it's what was picked last.)
      keepPitch={speed === 1 ? keep : keepPitch}
      bpm={bpm}
      onChange={(to, kept) => {
        keep = kept;
        setSpeed(ids, to, kept);
      }}
    />
  );
}

/** The selected clips, or all of them. */
export const openClipSpeed = (ids: string[], title: string) => ui.custom({ title, width: 272, render: () => <ClipSpeed ids={ids} /> });
