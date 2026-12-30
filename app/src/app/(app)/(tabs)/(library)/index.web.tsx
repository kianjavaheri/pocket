import { FolderSync } from 'lucide-react-native';
import { useWindowDimensions } from 'react-native';

import { importFiles } from '@/components/desktop/Sidebar';
import { TableEmpty, TrackTable } from '@/components/desktop/TrackTable';
import { Button } from '@/components/primitives';
import { StemReviewBanner } from '@/components/StemReview';
import { UploadTray } from '@/components/UploadTray';
import { isDesktop } from '@/lib/desktop';
import { chooseWatchFolder, useWatcher } from '@/lib/exportWatcher';
import { useLibrary } from '@/stores/library';
import { colors } from '@/theme';

/** Desktop: every song (stems tuck under their song). */
export default function Library() {
  const tracks = useLibrary((s) => s.tracks);
  const watching = useWatcher((s) => s.roots.length > 0);
  // The sidebar shows uploads; when it's tucked away (narrow window) show them here.
  const narrow = useWindowDimensions().width < 760;
  return (
    <TrackTable
      title="Library"
      tracks={tracks}
      banner={
        <>
          {narrow ? <UploadTray /> : null}
          <StemReviewBanner />
        </>
      }
      empty={
        <TableEmpty
          title="Drop your first bounce"
          body="Drag WAV, MP3, AIFF or FLAC files into this window. Re-export with the same name and it’s saved as a new version.">
          <Button title="Choose files…" hint="Add audio from your computer" onPress={() => void importFiles()} />
          {isDesktop && !watching ? (
            <Button title="Watch export folder" hint="What you export into it is added by itself" variant="secondary" icon={<FolderSync size={13} color={colors.text} />} onPress={() => void chooseWatchFolder()} />
          ) : null}
        </TableEmpty>
      }
    />
  );
}
