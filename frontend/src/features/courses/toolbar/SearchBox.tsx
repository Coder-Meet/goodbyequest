import { useEffect, useRef } from "react";
import { SearchInput } from "@/components/common/SearchInput";

/** Where "/" is a character being typed, or belongs to an open dialog, it is left alone. */
function keepsSlash(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || target.closest('input, textarea, select, [role="textbox"], [role="dialog"], [role="alertdialog"]') !== null;
}

export interface SearchBoxProps {
  value: string;
  onChange: (text: string) => void;
  /** Enter: search now rather than after the pause. */
  onCommit: () => void;
  /** Phones: the shorter placeholder and no "/" keycap. */
  compact: boolean;
}

/**
 * The explorer's search box (DESIGN-SPEC e, Input; i, Courses). It matches code, title and
 * description (CO-02); "/" anywhere else on the page puts the cursor in it, as its keycap says.
 */
export function SearchBox({ value, onChange, onCommit, compact }: SearchBoxProps) {
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey || keepsSlash(event.target)) return;
      event.preventDefault();
      input.current?.focus();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <div role="search">
      <SearchInput
        ref={input}
        aria-label="Search courses"
        placeholder={compact ? "Search courses. Try cs135." : "Search by code, title or description. Try cs135."}
        shortcut={compact ? undefined : "/"}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") onCommit();
        }}
        autoComplete="off"
        spellCheck={false}
        enterKeyHint="search"
      />
    </div>
  );
}
