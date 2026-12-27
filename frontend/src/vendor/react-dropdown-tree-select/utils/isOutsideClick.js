const getPath = (e) => {
  if (e.path) return e.path;

  let elem = e.target;
  const path = [elem];

  while (elem.parentElement) {
    elem = elem.parentElement;
    path.unshift(elem);
  }

  return path;
};

const isOutsideClick = (e, node) => {
  if (!(e instanceof Event)) return false;
  return !getPath(e).some((eventNode) => eventNode === node);
};

export default isOutsideClick;
