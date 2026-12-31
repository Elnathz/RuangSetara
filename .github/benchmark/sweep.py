"""Rank each model independently, breaking ties on latency."""
from itertools import product
import re


def grid():
    return product((1, 2, 3), (1, 3, 5), (160, 192, 256))


def errors(expected, actual):
    ref, hyp = [re.findall(r"\w+", s.casefold()) for s in (expected, actual)]
    row = list(range(len(hyp) + 1))
    for i, token in enumerate(ref, 1):
        prev, row = row, [i]
        for j, word in enumerate(hyp, 1):
            row.append(min(row[-1] + 1, prev[j] + 1, prev[j-1] + (word != token)))
    return row[-1]


def choose(rows):
    return min(rows)[2]
