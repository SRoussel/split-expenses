import { useEffect, useRef } from "react";

/** A <dialog> that opens as a modal when it mounts and closes when it goes. */
export function useModal() {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    d?.showModal();
    return () => d?.close();
  }, []);
  return ref;
}
