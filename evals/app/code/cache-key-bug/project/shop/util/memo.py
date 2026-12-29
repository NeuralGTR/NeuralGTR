"""A small cache for slow lookups: each result is kept, so the backend is asked once."""

import functools


def memo(fn):
    cache = {}

    @functools.wraps(fn)
    def wrapper(key, *rest):
        if key not in cache:
            cache[key] = fn(key, *rest)
        return cache[key]

    wrapper.cache = cache
    return wrapper
