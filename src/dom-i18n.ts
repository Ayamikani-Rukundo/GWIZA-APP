import { translateText, type Language } from "../mobile/i18n";

type TranslationRecord = { source: string; rendered: string };
const translatedTextNodes = new WeakMap<Text, TranslationRecord>();
const translatedAttributes = new WeakMap<Element, Map<string, TranslationRecord>>();
const translatedAttributesToWatch = ["aria-label", "aria-description", "aria-placeholder", "alt", "placeholder", "title"];
const userContentSelector = [
  "script", "style", "noscript", "textarea", "input", "[contenteditable=true]", "[data-no-translate]",
  ".message-line", ".journal-entry-content", ".conversation-details b", ".person-name",
  ".profile-mini b", ".topbar-profile-details b", ".chat-title b",
].join(",");

function isUserContent(node: Text) {
  return Boolean(node.parentElement?.closest(userContentSelector));
}

function translateNode(node: Text, language: Language) {
  if (isUserContent(node)) return;
  const current = node.nodeValue ?? "";
  const previous = translatedTextNodes.get(node);
  const source = previous && current === previous.rendered ? previous.source : current;
  const rendered = translateText(source, language);
  translatedTextNodes.set(node, { source, rendered });
  if (current !== rendered) node.nodeValue = rendered;
}

function translateAttribute(element: Element, attribute: string, language: Language) {
  if (element.matches(userContentSelector) && !element.matches("input,textarea")) return;
  const current = element.getAttribute(attribute);
  if (current === null) return;
  let records = translatedAttributes.get(element);
  if (!records) {
    records = new Map();
    translatedAttributes.set(element, records);
  }
  const previous = records.get(attribute);
  const source = previous && current === previous.rendered ? previous.source : current;
  const rendered = translateText(source, language);
  records.set(attribute, { source, rendered });
  if (current !== rendered) element.setAttribute(attribute, rendered);
}

export function observeDomLanguage(language: Language): () => void {
  document.documentElement.lang = language;
  const localize = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      translateNode(node as Text, language);
    } else if (node instanceof Element) {
      translatedAttributesToWatch.forEach((attribute) => translateAttribute(node, attribute, language));
      node.childNodes.forEach(localize);
    }
  };
  localize(document.body);
  const observer = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      if (mutation.type === "characterData" && mutation.target instanceof Text) {
        translateNode(mutation.target, language);
      } else if (mutation.type === "childList") {
        mutation.addedNodes.forEach(localize);
      } else if (mutation.type === "attributes" && mutation.target instanceof Element && mutation.attributeName) {
        translateAttribute(mutation.target, mutation.attributeName, language);
      }
    }
  });
  observer.observe(document.body, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: translatedAttributesToWatch,
  });
  return () => observer.disconnect();
}
