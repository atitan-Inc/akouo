"""Turns words into the sounds a mouth makes, using the CMU Pronouncing Dictionary."""
from functools import lru_cache

SOUNDS = ("AA", "AE", "AH", "AO", "AW", "AY", "B", "CH", "D", "DH", "EH", "ER", "EY", "F", "G", "HH", "IH", "IY", "JH", "K",
          "L", "M", "N", "NG", "OW", "OY", "P", "R", "S", "SH", "T", "TH", "UH", "UW", "V", "W", "Y", "Z", "ZH")


@lru_cache(maxsize=1)
def _dictionary() -> dict[str, list[list[str]]]:
    import cmudict

    return cmudict.dict()


def to_sounds(text: str) -> list[str] | None:
    """The sounds of a clip's words, in order. None if any word is not in the dictionary.

    A word with several pronunciations gets the first one listed. Stress marks are dropped, so
    "report" (R IH0 P AO1 R T) becomes R IH P AO R T.
    """
    out: list[str] = []
    for word in text.lower().split():
        said = _dictionary().get(word)
        if not said:
            return None
        out += [sound.rstrip("012") for sound in said[0]]
    return out or None
