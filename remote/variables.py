# Prints the notebook's variables as one line of JSON, and leaves no name of its own:
# not even __doc__, which a docstring here would set.


def _colab_pane_variables():
    import json
    import reprlib
    import types

    shell = get_ipython()  # noqa: F821 - the notebook's kernel defines it
    hidden = (types.ModuleType, types.FunctionType, types.BuiltinFunctionType, type)
    short = reprlib.Repr()
    short.maxstring = short.maxother = short.maxlong = 80
    rows = []
    for name, value in sorted(shell.user_ns.items()):
        if (
            name.startswith("_")
            or name in shell.user_ns_hidden
            or isinstance(value, hidden)
        ):
            continue
        size = text = ""
        try:
            shape = getattr(value, "shape", None)
            if shape is not None:
                size = " x ".join(str(side) for side in tuple(shape))
            elif hasattr(value, "__len__"):
                size = str(len(value))
        except Exception:  # noqa: BLE001 - an odd object's own error is not the list's
            size = ""
        try:
            text = " ".join(short.repr(value).split())[:120]
        except Exception:  # noqa: BLE001 - as above
            text = "(cannot be shown)"
        kind = type(value).__name__
        rows.append({"name": name, "type": kind, "size": size, "value": text})
    print("COLAB_PANE " + json.dumps({"rows": rows[:200], "more": len(rows[200:])}))


try:
    _colab_pane_variables()
finally:
    del _colab_pane_variables
