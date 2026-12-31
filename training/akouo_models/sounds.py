"""Turns words into the sounds a mouth makes, using the CMU Pronouncing Dictionary.

The dictionary is data/cmudict.dict, unchanged from github.com/cmusphinx/cmudict. Its licence is beside it.
"""
from functools import lru_cache
from pathlib import Path

DICTIONARY = Path(__file__).parent / "data" / "cmudict.dict"

SOUNDS = ("AA", "AE", "AH", "AO", "AW", "AY", "B", "CH", "D", "DH", "EH", "ER", "EY", "F", "G", "HH", "IH", "IY", "JH", "K",
          "L", "M", "N", "NG", "OW", "OY", "P", "R", "S", "SH", "T", "TH", "UH", "UW", "V", "W", "Y", "Z", "ZH")


@lru_cache(maxsize=1)
def _dictionary() -> dict[str, list[str]]:
    """Each word's first pronunciation. Further ones are listed as word(2), word(3) and are not used."""
    said = {}
    for line in DICTIONARY.read_text(encoding="utf-8").splitlines():
        word, *sounds = line.split("#")[0].split()  # some lines end in a # remark
        said[word] = [s.rstrip("012") for s in sounds]
    return said


def to_sounds(text: str, letter_names: bool = False) -> list[str] | None:
    """The sounds of a clip's words, in order. None if any word is not in the dictionary.

    A word with several pronunciations gets the first one listed. Stress marks are dropped, so
    "report" (R IY0 P AO1 R T) becomes R IY P AO R T. With `letter_names`, an "a" is the letter's
    name ("ay") and not the word in "a cat"; the dictionary's other single letters are names already.
    """
    out: list[str] = []
    for word in text.lower().split():
        said = _dictionary().get(word)
        if not said:
            return None
        out += ["EY"] if letter_names and word == "a" else said
    return out or None
