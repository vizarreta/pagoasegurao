import { useLayoutEffect, useRef, type ReactNode } from 'react';

export function FlowDialog({ label, onClose, children, trigger }: {
  label: string;
  onClose: () => void;
  children: ReactNode;
  trigger?: HTMLElement | null;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    const opener = trigger ?? document.activeElement;
    dialog.showModal();
    return () => {
      dialog.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, [trigger]);

  return <dialog ref={ref} className="flow-dialog" aria-label={label}
    onCancel={event => { event.preventDefault(); onClose(); }}>
    {children}
  </dialog>;
}
