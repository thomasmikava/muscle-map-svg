// The factory lets an embedding environment supply React and its own view
// loader. This module has no dependency on a specific React instance or atlas.
export function createAnatomyComponent(React, loadView) {
  const {createElement, useEffect, useId, useMemo, useState} = React;

  function element(node, key, onHover) {
    if (typeof node === "string") return node;
    const {name, attrs, children} = node;
    const props = {...attrs, key: attrs.id ?? key};
    if (onHover && attrs["data-muscle-id"]) {
      props.onPointerEnter = () => onHover(attrs["data-muscle-id"]);
      props.onPointerLeave = () => onHover(null);
    }
    return createElement(name, props, Array.isArray(children)
      ? children.map((child, index) => element(child, index, onHover))
      : children);
  }

  return function Anatomy({view, config, style, className, "aria-label": label, loading = null,
    fallback = null, onError, onMuscleHover}) {
    const id = useId();
    const [request, setRequest] = useState(null);
    useEffect(() => {
      if (typeof view !== "string") return;
      let stale = false;
      Promise.resolve().then(() => loadView(view)).then(
        data => { if (!stale) setRequest({name: view, data}); },
        error => { if (!stale) setRequest({name: view, error: asError(error)}); },
      );
      return () => { stale = true; };
    }, [view]);
    const current = typeof view === "string"
      ? request?.name === view ? request : null
      : {data: view};
    const data = current?.data;
    const result = useMemo(() => {
      if (!data) return null;
      try {
        const prefix = "atlas-" + id.replace(/[^A-Za-z0-9_-]/g, "_") + "-";
        return {svg: data.drawing(config, {prefix, react: true})};
      } catch (error) {
        return {error: asError(error)};
      }
    }, [data, config, id]);
    const error = current?.error ?? result?.error;
    useEffect(() => { if (error) onError?.(error); }, [error, onError]);
    if (error) return fallback;
    if (!result?.svg) return loading;
    const {attrs, children} = result.svg;
    return createElement("svg", {...attrs, "aria-label": label ?? attrs["aria-label"], className, style},
      children.map((node, index) => element(label != null && node.name === "title"
        ? {...node, children: label} : node, index, onMuscleHover)));
  };
}

function asError(value) {
  return value instanceof Error ? value : new Error(String(value));
}
