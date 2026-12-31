const isOutsideClick = (event: MouseEvent, node: HTMLElement | null) =>
  event.target instanceof Node &&
  (event.target === node || !node?.contains(event.target));
export default isOutsideClick;
