"use client";

import { type ReactNode, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { CheckIcon, CloseIcon, CopyIcon } from "./gallery/GalleryIcons";

type CopyButtonProps = {
  text: string;
  label: string;
  copiedLabel: string;
  variant?: "default" | "accent";
};

/** One-click clipboard copy button with temporary visual confirmation. */
export function CopyButton({
  text,
  label,
  copiedLabel,
  variant = "default",
}: CopyButtonProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Fallback for restricted clipboard contexts
      const textarea = document.createElement("textarea");
      textarea.value = text;
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand("copy");
      document.body.removeChild(textarea);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    }
  };

  const baseClass =
    "inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors";
  const toneClass =
    variant === "accent"
      ? copied
        ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-600 dark:text-emerald-300"
        : "border-[var(--gallery-accent-warm)]/40 bg-[var(--gallery-accent-warm)]/12 text-[var(--gallery-accent-warm)] hover:bg-[var(--gallery-accent-warm)]/20"
      : copied
        ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-600 dark:text-emerald-300"
        : "border-[var(--gallery-border)] bg-[var(--gallery-bg-card)] text-[var(--gallery-text-secondary)] hover:border-[var(--gallery-accent-warm)]/40 hover:text-[var(--gallery-text-primary)]";

  return (
    <button
      type="button"
      onClick={handleCopy}
      className={`${baseClass} ${toneClass}`}
    >
      {copied ? (
        <CheckIcon className="h-3 w-3" />
      ) : (
        <CopyIcon className="h-3 w-3" />
      )}
      <span>{copied ? copiedLabel : label}</span>
    </button>
  );
}

type ModalProps = {
  isOpen: boolean;
  onClose: () => void;
  titleId: string;
  title: string;
  subtitle?: string;
  closeLabel: string;
  children: ReactNode;
};

/** Shared accessible warm-themed dialog shell supporting Escape & backdrop dismissal. */
export function ActionModal({
  isOpen,
  onClose,
  titleId,
  title,
  subtitle,
  closeLabel,
  children,
}: ModalProps) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen || !mounted) {
    return null;
  }

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      className="fixed inset-0 z-[100] flex items-center justify-center p-4"
    >
      <button
        type="button"
        className="absolute inset-0 h-full w-full cursor-default bg-black/55 backdrop-blur-xs"
        onClick={onClose}
        aria-label={closeLabel}
      />
      <div
        className="relative z-10 flex max-h-[85vh] w-full max-w-2xl flex-col rounded-2xl border border-[var(--gallery-border)] bg-[var(--gallery-bg-card)] text-[var(--gallery-text-primary)]"
        style={{ boxShadow: "var(--gallery-shadow-card)" }}
      >
        <div className="flex items-start justify-between gap-4 border-b border-[var(--gallery-border)] px-6 py-4">
          <div className="min-w-0">
            <h2 id={titleId} className="font-display text-2xl leading-tight">
              {title}
            </h2>
            {subtitle && (
              <p className="mt-1 text-xs leading-relaxed text-[var(--gallery-text-secondary)]">
                {subtitle}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={closeLabel}
            className="shrink-0 cursor-pointer rounded-full border border-[var(--gallery-border)] bg-[var(--gallery-bg-surface)] p-1.5 text-[var(--gallery-text-secondary)] transition-colors hover:text-[var(--gallery-text-primary)]"
          >
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>

        <div className="overflow-y-auto px-6 py-5">{children}</div>
      </div>
    </div>,
    document.body,
  );
}
