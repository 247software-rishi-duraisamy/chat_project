import { useEffect, useState } from 'react';

const isVisible = () => document.visibilityState === 'visible';

/** True while the browser tab is visible. A hidden tab, for example a minimized window, gives false. */
export function usePageVisible(): boolean {
  const [visible, setVisible] = useState(isVisible);

  useEffect(() => {
    const onChange = () => setVisible(isVisible());
    document.addEventListener('visibilitychange', onChange);
    return () => document.removeEventListener('visibilitychange', onChange);
  }, []);

  return visible;
}
