"""ClickOrderTask: where to click, in order, on a picture (icons, shapes, digits or characters). One or two model calls.

    BROWSA_API_KEY=agt_live_... python ClickOrderTask.py picture.png first.png second.png third.png
    add --all for every parameter

Send the picture to click in and the pictures of the items in click order, as the page showed them.
Solution: {"points": [[x, y], ...]} in the picture's own pixels, in click order; you click them.
Parameters, price and measured pass rate: GET https://captcha.browsa.io/types
"""
from _run import b64file, cli, show

TYPE = "ClickOrderTask"


def basic(picture: str, references: list) -> dict:
    """The picture and up to 6 pictures of the items, in click order, as base64."""
    return {"type": TYPE, "image": picture, "references": references}


def all_options(picture: str, strip: str, website_url: str = "https://example.com/") -> dict:
    """The items as one strip side by side, with every other parameter."""
    return {
        "type": TYPE,
        "image": picture,
        "referenceStrip": strip,                  # instead of references
        "split": "even",                          # how the strip is cut: "even" or "ink"
        "crop": [0, 0, 300, 200],                 # only this part of the picture is clicked in: x, y, width, height
        "referenceCrop": [0, 200, 300, 40],       # or the strip is a part of the picture itself
        "snap": "dark",                           # move each answer onto the icon it meant: "dark" or "colour"
        "what": "black icons",                    # what the items are, in a few words
        "strongFirst": False,                     # True after the site refused an answer
        "order": "the moon, then the star",       # instead of pictures: the order in words
        "count": 2,                               # how many items, with order
        "websiteURL": website_url,                # only used for your per-site limits
    }


if __name__ == "__main__":
    everything, (picture, *items) = cli(__doc__, 2)
    if everything:
        show(all_options(b64file(picture), b64file(items[0])))
    else:
        show(basic(b64file(picture), [b64file(p) for p in items]))
