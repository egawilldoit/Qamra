/** Something new to read. A word beside it, or on its button, says the same. */
export function NewDot({ className = '' }: { className?: string }) {
  return <span aria-hidden="true" className={`size-2.5 shrink-0 rounded-full bg-new ${className}`} />
}
