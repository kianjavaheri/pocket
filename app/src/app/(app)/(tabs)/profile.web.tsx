import { useEffect } from 'react';

import { showActiveTab } from '@/components/desktop/tabs';
import { useUi } from '@/stores/ui';

/** On desktop settings are a window over the app, not a page: this address opens it over the tab you were on. */
export default function Settings() {
  useEffect(() => {
    useUi.setState({ settings: 'general' });
    showActiveTab();
  }, []);
  return null;
}
