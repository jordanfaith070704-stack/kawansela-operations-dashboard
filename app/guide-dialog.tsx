"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, X } from "lucide-react";
import styles from "./operator-feature-guide.module.css";

export function GuideDialog({ title, onClose, closeLabel = "Kembali", onBack, stock = false, children }: {
  title: string;
  onClose: () => void;
  closeLabel?: string;
  onBack?: () => void;
  stock?: boolean;
  children: ReactNode;
}) {
  const panel = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const titleId = useId();

  useEffect(() => {
    const origin = document.activeElement;
    const dialog = panel.current;
    dialog?.showModal();
    return () => {
      dialog?.close();
      if (origin instanceof HTMLElement) origin.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    if (panel.current) panel.current.scrollTop = 0;
    heading.current?.focus({ preventScroll: true });
  }, [title]);

  return <dialog ref={panel} className={styles.dialog} data-stock={stock || undefined} aria-labelledby={titleId}
    onCancel={event => { event.preventDefault(); onClose(); }}>
    <div className={styles.head}>
      {stock && <button type="button" className={styles.dialogIcon} onClick={onBack ?? onClose}
        aria-label={onBack ? "Kembali ke panduan stok dapur" : "Kembali"}><ArrowLeft size={21} aria-hidden="true" /></button>}
      <h2 ref={heading} tabIndex={-1} id={titleId}>{title}</h2>
      {stock ? onBack && <button type="button" className={styles.dialogIcon} aria-label="Tutup panduan" onClick={onClose}>
        <X size={21} aria-hidden="true" />
      </button> : <button data-ui="compact" className={styles.back} type="button" onClick={onClose}>{closeLabel}</button>}
    </div>
    {children}
  </dialog>;
}

export function GuideVideo({ name, file, transcript, playOnOpen = false }: {
  name: string; file: string; transcript: readonly string[]; playOnOpen?: boolean;
}) {
  const player = useRef<HTMLVideoElement>(null);
  const textGuide = useRef<HTMLDetailsElement>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    const video = player.current;
    if (playOnOpen && video) {
      // The user tapped a play button. Native controls remain usable if playback is denied.
      void video.play().catch(() => {});
    }
    return () => { video?.pause(); };
  }, [playOnOpen]);
  return <>
    <video ref={player} className={styles.video} width={528} height={548} controls playsInline preload="none"
      aria-label={`Video panduan ${name}`} poster={`/panduan/${file}.webp`} src={`/panduan/${file}.mp4`}
      onError={() => {
        setError(true);
        if (textGuide.current) textGuide.current.open = true;
      }}
      onPlaying={() => setError(false)} />
    {error && <>
      <p role="status">Video belum bisa diputar. Langkahnya tersedia di Teks video.</p>
      <button data-ui="secondary" className={styles.back} type="button" onClick={() => {
        const video = player.current;
        if (!video) return;
        video.focus({ preventScroll: true });
        video.load();
        void video.play().catch(() => { /* Native controls and the text guide remain available. */ });
      }}>Coba putar lagi</button>
    </>}
    <details ref={textGuide} className={styles.transcript}>
      <summary>Teks video</summary>
      <ol>{transcript.map(step => <li key={step}>{step}</li>)}</ol>
    </details>
  </>;
}
