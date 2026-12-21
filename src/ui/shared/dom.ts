import { createElement, type IconNode } from "lucide";

/**
 * Renders a Lucide icon node to an inline SVG HTML string.
 */
export function renderIcon(icon: IconNode, size = 16, strokeWidth = 2): string {
  return createElement(icon, { width: size, height: size, "stroke-width": strokeWidth }).outerHTML;
}
