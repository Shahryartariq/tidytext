from __future__ import annotations

import json

from django.conf import settings
from django.core.exceptions import RequestDataTooBig, TooManyFieldsSent
from django.http import Http404, HttpRequest, HttpResponse
from django.shortcuts import render
from django.urls import reverse
from django.utils.safestring import mark_safe
from django.views.decorators.cache import cache_control, never_cache
from django.views.decorators.http import require_GET, require_http_methods

from tools import transforms
from tools.catalog import COMMON_FAQS, HOME, TOOLS, TOOLS_BY_SLUG, Tool

MAX_INPUT_CHARS = 200_000
# How much of a post over the upload limit is read and thrown away, so that the answer arrives.
MAX_DISCARDED_BYTES = 20 * 1024 * 1024

# Google Search Console ownership check. Keep it live or the site loses verification.
GOOGLE_VERIFICATION_FILE = "google4adfdcaade9a40a0.html"

LINE_BREAK_CHOICES = (
    ("keep", "Keep line breaks", "Leave line breaks where they are"),
    ("paragraphs", "Join lines, keep paragraphs", "Join broken lines but keep paragraphs (best for PDFs)"),
    ("remove", "Put everything on one line", "Every line break becomes a space"),
)
CASE_CHOICES = (
    ("keep", "Keep as is"),
    ("sentence", "Sentence case"),
    ("lower", "lowercase"),
    ("upper", "UPPERCASE"),
    ("title", "Title Case"),
)
SORT_CHOICES = (
    ("keep", "Keep order"),
    ("az", "A to Z"),
    ("za", "Z to A"),
)
# The options, grouped the way the sidebar shows them: (group, [(flag, label, hint), ...]).
FLAG_GROUPS = (
    (
        "Lines",
        (
            ("fix_hyphenation", "Rejoin split words", "Join words split across lines, like infor- mation"),
            ("remove_empty_lines", "Remove empty lines", "Delete blank and whitespace-only lines"),
            ("remove_duplicate_lines", "Remove duplicate lines", "Keep only the first copy of each line"),
        ),
    ),
    (
        "Spaces and characters",
        (
            ("remove_extra_spaces", "Remove extra spaces", "Double spaces, tabs and spaces at line ends"),
            ("remove_invisible", "Remove invisible characters", "Zero-width spaces and soft hyphens"),
            ("straighten_quotes", "Straighten curly quotes", "Curly quotes and long dashes become plain"),
            ("strip_html", "Remove HTML tags", "Remove markup and keep the text"),
            ("remove_punctuation", "Remove punctuation", "Commas, periods, quotes and dashes"),
        ),
    ),
    (
        "Wording",
        (
            ("fix_grammar", "Fix grammar", "your good → you're good, dont → don't"),
            ("paraphrase", "Paraphrase", "is able to → can, very tired → exhausted"),
            ("humanize", "Humanize", "Plain words, contractions and a few typos"),
        ),
    ),
)
FLAG_CHOICES = tuple(choice for _, choices in FLAG_GROUPS for choice in choices)

# Groups for the tool list under the editor.
TOOL_GROUPS = ("Lines", "Spaces and characters", "Letter case", "Writing")


def _json_ld(data: list[dict]) -> str:
    # Escape "<" so the JSON can never close the surrounding <script> tag.
    return mark_safe(json.dumps(data, ensure_ascii=False).replace("<", "\\u003c"))  # noqa: S308


def _structured_data(request: HttpRequest, tool: Tool, faqs, page_url: str) -> str:
    site_url = request.site_url
    data: list[dict] = [
        {
            "@context": "https://schema.org",
            "@type": "WebApplication",
            "name": tool.title if tool.slug else "TidyText",
            "url": page_url,
            "description": tool.description,
            "applicationCategory": "UtilitiesApplication",
            "operatingSystem": "Any",
            "browserRequirements": "Requires a modern web browser",
            "isAccessibleForFree": True,
            "offers": {"@type": "Offer", "price": "0", "priceCurrency": "USD"},
        }
    ]
    if faqs:
        data.append(
            {
                "@context": "https://schema.org",
                "@type": "FAQPage",
                "mainEntity": [
                    {
                        "@type": "Question",
                        "name": question,
                        "acceptedAnswer": {"@type": "Answer", "text": answer},
                    }
                    for question, answer in faqs
                ],
            }
        )
    if tool.slug:
        data.append(
            {
                "@context": "https://schema.org",
                "@type": "BreadcrumbList",
                "itemListElement": [
                    {"@type": "ListItem", "position": 1, "name": "TidyText", "item": site_url + "/"},
                    {"@type": "ListItem", "position": 2, "name": tool.name, "item": page_url},
                ],
            }
        )
    return _json_ld(data)


def _discard_body(request: HttpRequest) -> None:
    """
    Read what is left of the post. If the server closes a connection that still has unread data,
    the browser shows "connection reset" instead of the page with the message.
    """
    left = MAX_DISCARDED_BYTES
    while left > 0 and (chunk := request.read(64 * 1024)):
        left -= len(chunk)


def _options_from_post(request: HttpRequest) -> transforms.Options:
    return transforms.Options.build(
        request.POST.get("line_breaks", "keep"),
        request.POST.get("case", "keep"),
        request.POST.getlist("flags"),
        request.POST.get("sort", "keep"),
        request.POST.get("find", ""),
        request.POST.get("replace", ""),
    )


@require_http_methods(["GET", "HEAD", "POST"])
def tool_page(request: HttpRequest, slug: str = "") -> HttpResponse:
    tool = TOOLS_BY_SLUG.get(slug) if slug else HOME
    if tool is None:
        raise Http404("Unknown tool")

    options = tool.options
    text = tool.example
    output = None
    error = ""
    status = 200

    too_long = f"That text is too long. Paste up to {MAX_INPUT_CHARS:,} characters at a time."
    if request.method == "POST":
        # Fallback for visitors without JavaScript. The text is formatted and returned,
        # never stored or logged.
        try:
            options = _options_from_post(request)
            # Browsers post a line break as \r\n but count it as one character in the box.
            text = transforms.normalize_newlines(request.POST.get("text", ""))
        except (RequestDataTooBig, TooManyFieldsSent):
            # The body is over the upload limit: answer with the form and a clear message
            # instead of Django's bare "Bad Request" page.
            options, text, error, status = tool.options, "", too_long, 413
            _discard_body(request)
        else:
            if len(text) > MAX_INPUT_CHARS:
                error = too_long
                text = text[:MAX_INPUT_CHARS]
                status = 413
            elif not text.strip():
                error = "Paste some text first, then choose Clean text."
                status = 400
            else:
                try:
                    output = transforms.apply(text, options)
                except transforms.OutputTooLarge:
                    error = (
                        "That replacement would make the text longer than "
                        f"{transforms.MAX_OUTPUT_CHARS:,} characters. Use a shorter replacement."
                    )
                    status = 413
    else:
        output = transforms.apply(text, options)

    faqs = tool.faqs + COMMON_FAQS
    page_url = request.site_url + request.path
    tool_groups = [
        (group, [t for t in TOOLS if t.group == group and t.slug != tool.slug]) for group in TOOL_GROUPS
    ]
    before = transforms.stats(text)
    after = transforms.stats(output) if output is not None else None
    details = transforms.details(output if output is not None else text)

    response = render(
        request,
        "tools/tool.html",
        {
            "tool": tool,
            "is_home": not tool.slug,
            "tools": TOOLS,
            "options": options,
            "text": text,
            "is_example": request.method != "POST",
            "output": output if output is not None else "",
            "error": error,
            "before": before,
            "after": after,
            "details": details,
            "shown": after if after is not None else before,
            "show_details": tool.show_details,
            "show_find": tool.show_find or bool(options.find),
            "faqs": faqs,
            "line_break_choices": LINE_BREAK_CHOICES,
            "case_choices": CASE_CHOICES,
            "sort_choices": SORT_CHOICES,
            "flag_groups": FLAG_GROUPS,
            "tool_groups": tool_groups,
            "max_chars": MAX_INPUT_CHARS,
            "structured_data": _structured_data(request, tool, faqs, page_url),
            "form_action": reverse("tool", args=[tool.slug]) if tool.slug else reverse("home"),
        },
        status=status,
    )
    if request.method == "POST":
        response["Cache-Control"] = "no-store"
    if tool.ai_paraphrase:
        response._csp_config = settings.AI_PARAPHRASE_CSP
    return response


@require_GET
def about(request: HttpRequest) -> HttpResponse:
    return render(request, "about.html", {"tools": TOOLS})


@require_GET
def privacy(request: HttpRequest) -> HttpResponse:
    return render(request, "privacy.html", {"tools": TOOLS})


@require_GET
@cache_control(public=True, max_age=86400)
def robots_txt(request: HttpRequest) -> HttpResponse:
    lines = [
        "User-agent: *",
        "Allow: /",
        "",
        f"Sitemap: {request.site_url}{reverse('sitemap')}",
        "",
    ]
    return HttpResponse("\n".join(lines), content_type="text/plain; charset=utf-8")


@require_GET
@cache_control(public=True, max_age=86400)
def google_site_verification(request: HttpRequest) -> HttpResponse:
    return HttpResponse(
        f"google-site-verification: {GOOGLE_VERIFICATION_FILE}",
        content_type="text/html; charset=utf-8",
    )


@require_GET
@never_cache
def healthz(request: HttpRequest) -> HttpResponse:
    return HttpResponse("ok", content_type="text/plain")


def page_not_found(request: HttpRequest, exception: Exception | None = None) -> HttpResponse:
    return render(request, "404.html", {"tools": TOOLS}, status=404)


def server_error(request: HttpRequest) -> HttpResponse:
    # Rendered without a request context, so it can't fail on context processors.
    from django.template.loader import get_template

    return HttpResponse(get_template("500.html").render(), status=500)
