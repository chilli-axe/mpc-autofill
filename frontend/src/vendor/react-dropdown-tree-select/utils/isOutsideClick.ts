const isOutsideClick = (event: MouseEvent, node: HTMLElement | null) =>
  event.target instanceof Node && !node?.contains(event.target);
export default isOutsideClick;
