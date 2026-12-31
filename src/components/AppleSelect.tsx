import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';

export interface AppleSelectOption {
  value: string;
  label: string;
  group?: string;
  hint?: string;
  disabled?: boolean;
}

interface AppleSelectProps {
  value: string;
  options: AppleSelectOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  title?: string;
  size?: 'sm' | 'md';
  className?: string;
  style?: CSSProperties;
  menuMinWidth?: number;
  align?: 'left' | 'right';
  disabled?: boolean;
}

export function AppleSelect({
  value,
  options,
  onChange,
  placeholder = '请选择…',
  title,
  size = 'md',
  className = '',
  style,
  menuMinWidth,
  align = 'left',
  disabled = false,
}: AppleSelectProps) {
  const [open, setOpen] = useState(false);
  const [highlightIdx, setHighlightIdx] = useState(-1);
  const [menuPos, setMenuPos] = useState<{ top: number; left: number; minWidth: number; maxHeight: number }>({
    top: 0,
    left: 0,
    minWidth: 160,
    maxHeight: 300,
  });

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const selectedOption = useMemo(
    () => options.find((o) => o.value === value) || null,
    [options, value]
  );

  const updateMenuPosition = () => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const minW = Math.max(rect.width, menuMinWidth || 0, 140);
    const estHeight = Math.min(320, options.length * 30 + 28);
    const spaceBelow = window.innerHeight - rect.bottom - 10;
    const spaceAbove = rect.top - 10;
    const flipUp = spaceBelow < Math.min(estHeight, 180) && spaceAbove > spaceBelow;
    const maxHeight = Math.max(120, Math.min(320, flipUp ? spaceAbove : spaceBelow));
    const actualHeight = Math.min(estHeight, maxHeight);
    const top = flipUp ? Math.max(8, rect.top - actualHeight - 5) : rect.bottom + 5;
    let left = align === 'right' ? rect.right - minW : rect.left;
    if (left + minW > window.innerWidth - 8) left = Math.max(8, window.innerWidth - minW - 8);
    if (left < 8) left = 8;
    setMenuPos({ top, left, minWidth: minW, maxHeight });
  };

  useLayoutEffect(() => {
    if (!open) return;
    updateMenuPosition();
    const curIdx = options.findIndex((o) => o.value === value && !o.disabled);
    setHighlightIdx(curIdx >= 0 ? curIdx : options.findIndex((o) => !o.disabled));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, options.length]);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setHighlightIdx((prev) => {
          for (let i = prev + 1; i < options.length; i++) {
            if (!options[i].disabled) return i;
          }
          return prev;
        });
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setHighlightIdx((prev) => {
          for (let i = prev - 1; i >= 0; i--) {
            if (!options[i].disabled) return i;
          }
          return prev;
        });
      } else if (e.key === 'Enter' && highlightIdx >= 0 && options[highlightIdx] && !options[highlightIdx].disabled) {
        e.preventDefault();
        onChange(options[highlightIdx].value);
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    const handleScrollOrResize = (e: Event) => {
      if (e.type === 'scroll' && menuRef.current?.contains(e.target as Node)) return;
      setOpen(false);
    };

    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKey);
    window.addEventListener('resize', handleScrollOrResize);
    window.addEventListener('scroll', handleScrollOrResize, true);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKey);
      window.removeEventListener('resize', handleScrollOrResize);
      window.removeEventListener('scroll', handleScrollOrResize, true);
    };
  }, [open, highlightIdx, options, onChange]);

  useEffect(() => {
    if (!open || highlightIdx < 0 || !menuRef.current) return;
    const item = menuRef.current.querySelector(`[data-idx="${highlightIdx}"]`) as HTMLElement | null;
    item?.scrollIntoView({ block: 'nearest' });
  }, [open, highlightIdx]);

  const renderedMenu = open
    ? createPortal(
        <div
          ref={menuRef}
          className="apple-select-menu"
          role="listbox"
          style={{
            top: menuPos.top,
            left: menuPos.left,
            minWidth: menuPos.minWidth,
            maxHeight: menuPos.maxHeight,
          }}
        >
          {options.map((opt, idx) => {
            const prevGroup = idx > 0 ? options[idx - 1].group : undefined;
            const showGroupHeader = opt.group && opt.group !== prevGroup;
            const isSelected = opt.value === value;
            const isHighlighted = idx === highlightIdx;
            return (
              <div key={`${opt.value}_${idx}`}>
                {showGroupHeader && (
                  <>
                    {idx > 0 && <div className="apple-select-group-sep" />}
                    <div className="apple-select-group">{opt.group}</div>
                  </>
                )}
                <button
                  type="button"
                  data-idx={idx}
                  role="option"
                  aria-selected={isSelected}
                  disabled={opt.disabled}
                  className={`apple-select-option ${isSelected ? 'selected' : ''} ${isHighlighted ? 'highlighted' : ''}`}
                  onMouseEnter={() => !opt.disabled && setHighlightIdx(idx)}
                  onClick={() => {
                    if (opt.disabled) return;
                    onChange(opt.value);
                    setOpen(false);
                    triggerRef.current?.focus();
                  }}
                >
                  <span className="apple-select-check">
                    {isSelected && <Check size={12} strokeWidth={2.5} />}
                  </span>
                  <span className="apple-select-label">{opt.label}</span>
                  {opt.hint && <span className="apple-select-hint">{opt.hint}</span>}
                </button>
              </div>
            );
          })}
        </div>,
        document.body
      )
    : null;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        title={title || selectedOption?.label || placeholder}
        className={`apple-select-trigger ${size === 'sm' ? 'sm' : ''} ${open ? 'open' : ''} ${className}`.trim()}
        style={style}
        onClick={() => !disabled && setOpen((v) => !v)}
      >
        <span className="apple-select-value">{selectedOption ? selectedOption.label : placeholder}</span>
        <ChevronDown size={12} className={`apple-select-chevron ${open ? 'open' : ''}`} />
      </button>
      {renderedMenu}
    </>
  );
}
