/**
 * Returns a ref callback that publishes the element's height as the CSS custom property `property` on the root element,
 * kept current with a ResizeObserver and removed when the element unmounts. Create it once at module level so the ref
 * keeps its identity across renders.
 */
export function publishHeight(property: string) {
  return (element: HTMLElement | null) => {
    if (!element) return;
    const root = document.documentElement.style;
    const publish = () => root.setProperty(property, `${element.getBoundingClientRect().height}px`);
    publish();
    const observer = new ResizeObserver(publish);
    observer.observe(element);
    return () => {
      observer.disconnect();
      root.removeProperty(property);
    };
  };
}
