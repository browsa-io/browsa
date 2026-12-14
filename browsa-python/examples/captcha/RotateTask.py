"""RotateTask: how far to turn a disc so it continues the picture around it, worked out from the two pictures. No model.

    BROWSA_API_KEY=agt_live_... python RotateTask.py disc.png background.png
    add --all for every parameter

Send the disc and the picture with the empty disc area exactly as the page loaded them.
Solution: {"angle": 142.0, ...}, clockwise degrees; you drag the slider by angle / 360 of its travel.
Parameters, price and measured pass rate: GET https://captcha.browsa.io/types
"""
from _run import b64file, cli, show

TYPE = "RotateTask"


def basic(disc: str, background: str) -> dict:
    """The disc to turn and the picture around its empty area, as base64."""
    return {"type": TYPE, "imageDisc": disc, "imageBackground": background}


def all_options(disc: str, background: str, disc_css_width: float = 150, bg_css_width: float = 300,
                disc_center: list | None = None, website_url: str = "https://example.com/") -> dict:
    return {
        "type": TYPE,
        "imageDisc": disc,
        "imageBackground": background,
        "discCssWidth": disc_css_width,                  # the disc's width on the page, CSS px
        "bgCssWidth": bg_css_width,                      # the picture's width on the page, CSS px
        "discCenter": disc_center or [150, 100],         # the disc's centre on the picture, CSS px, if not the middle
        "websiteURL": website_url,                       # only used for your per-site limits
    }


if __name__ == "__main__":
    everything, (disc, background, *_) = cli(__doc__, 2)
    pics = (b64file(disc), b64file(background))
    show(all_options(*pics) if everything else basic(*pics))
