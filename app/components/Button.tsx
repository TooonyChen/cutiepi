// Ported to NSH from Beautiful UI (MIT, (c) 2026 Shane Levine).
// Pill-shaped by default: explicit symmetric padding rather than a fixed
// height, so top and bottom spacing stay equal.

import type { JSX } from "nsh";
import { Text } from "nsh";
import { Button as BaseButton } from "nsh/base";
import { shadow } from "../theme/tokens";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "accent" | "success" | "quiet";
export type ButtonSize = "xs" | "sm" | "md";

const filledShadow = "shadow-[inset_0_1px_0_rgba(255,255,255,0.14)]";

const base =
  "flex-row items-center justify-center font-medium select-none transition duration-150 ease-out active:scale-[0.96] disabled:opacity-50";

const variants: Record<ButtonVariant, string> = {
  primary: `bg-ink text-canvas hover:opacity-90 ${filledShadow}`,
  secondary: `bg-surface text-ink ${shadow.btn} hover:bg-inset aria-expanded:bg-hover`,
  ghost: "bg-hover-2 text-ink hover:bg-line-strong",
  accent: `bg-accent text-white hover:bg-accent-ink ${filledShadow}`,
  success: `bg-green text-white hover:brightness-95 ${filledShadow}`,
  // Transparent until hovered, for dense toolbars and action rows.
  quiet: "text-ink hover:bg-hover",
};

const sizes: Record<ButtonSize, string> = {
  // Compact toolbar pill: fixed height, lighter weight.
  xs: "h-7 rounded-full px-2.5 text-[12px] font-normal leading-none gap-1",
  // The canonical action pill: 27pt tall, roomy sides.
  sm: "h-[27px] px-3 text-[13px] leading-none rounded-full gap-1.5",
  md: "px-4 py-[9px] text-[14px] leading-none rounded-full gap-2",
};

export function buttonClass(variant: ButtonVariant = "secondary", size: ButtonSize = "md"): string {
  return `${base} ${variants[variant]} ${sizes[size]}`;
}

export type ButtonProps = {
  label?: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  disabled?: boolean;
  /** For a button that opens a menu: styles the open state. */
  expanded?: boolean;
  leading?: JSX.Element;
  trailing?: JSX.Element;
  accessibilityLabel?: string;
  testID?: string;
  class?: string;
  onPress?: () => void;
};

export function Button(props: ButtonProps) {
  return (
    <BaseButton
      onPress={() => props.onPress?.()}
      disabled={props.disabled ?? false}
      expanded={props.expanded}
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      testID={props.testID}
      class={`${buttonClass(props.variant, props.size)} ${props.class ?? ""}`}
    >
      {props.leading}
      {props.label !== undefined ? <Text>{props.label}</Text> : null}
      {props.trailing}
    </BaseButton>
  );
}
