"""AltchaTask: the payload for an ALTCHA form field, worked out from the widget's challenge. No browser, no model.

    BROWSA_API_KEY=agt_live_... python AltchaTask.py challenge.json
    add --all for every parameter

challenge.json is what the widget's challenge URL returned, exactly as served.
Solution: {"payload": "eyJ...", "number": 4321, "took_ms": 80}; put `payload` in the form's altcha field.
Parameters, price and measured pass rate: GET https://captcha.browsa.io/types
"""
import json

from _run import cli, show

TYPE = "AltchaTask"


def basic(challenge: dict) -> dict:
    """The challenge JSON the widget fetched."""
    return {"type": TYPE, "challenge": challenge}


def all_options(challenge: dict, website_url: str = "https://example.com/contact") -> dict:
    return {
        "type": TYPE,
        "challenge": challenge,
        "websiteURL": website_url,     # only used for your per-site limits
    }


if __name__ == "__main__":
    everything, (path, *_) = cli(__doc__, 1)
    with open(path) as f:
        ch = json.load(f)
    show(all_options(ch) if everything else basic(ch))
