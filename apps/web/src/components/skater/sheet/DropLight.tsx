/** Over the whole sheet while a file is held over it: it's lit, and says what letting go does. */
export function DropLight() {
  return (
    <div
      data-slot="sheet-drop"
      className="pointer-events-none absolute inset-0 z-(--z-gobar) flex items-end justify-center border-2 border-solid border-fg bg-lift-08 pb-(--space-8)"
    >
      <span className="bg-fg px-(--space-4) py-(--space-2) text-row font-medium text-bg">
        Drop to add to your photos
      </span>
    </div>
  );
}
