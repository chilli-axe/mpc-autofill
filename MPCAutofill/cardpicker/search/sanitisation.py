import json
import re
import string


def text_to_list(input_text: str) -> list[int]:
    # Helper function to translate strings like "[2, 4, 5, 6]" into lists
    if input_text == "":
        return []
    if re.match(r"\[(\d+, ?)*\d?\]", input_text):
        return json.loads(input_text)
    return []  # Unexpected format, return an empty list


def fix_whitespace(input_str: str) -> str:
    # Replace any consecutive whitespace characters by a single splace and strip the string
    return re.sub(r"\s+", " ", input_str).strip()


_REMOVE_PUNCTUATION = str.maketrans("", "", string.punctuation + "’")
_REMOVE_DIGITS = str.maketrans("", "", string.digits)


def canonical_card_face_name_to_searchable(name: str) -> str:
    return fix_whitespace(name.lower().replace("-", " ").translate(_REMOVE_PUNCTUATION))


def card_name_to_searchable(input_str: str) -> str:
    if not input_str:
        return ""

    name = re.sub(r"[\(\[].*?[\)\]]", "", input_str)
    return canonical_card_face_name_to_searchable(name.translate(_REMOVE_DIGITS))


__all__ = ["text_to_list", "fix_whitespace", "canonical_card_face_name_to_searchable", "card_name_to_searchable"]
