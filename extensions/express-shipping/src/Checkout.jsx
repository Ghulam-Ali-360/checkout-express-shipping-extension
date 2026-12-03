import '@shopify/ui-extensions/preact';
import {render} from 'preact';
import {useEffect, useRef, useState} from 'preact/hooks';
import {
  useAppMetafields,
  useApplyCartLinesChange,
  useCartLines,
  useDeliveryGroups,
} from '@shopify/ui-extensions/checkout/preact';

export default async () => {
  render(<Extension />, document.body);
};

const NAMESPACE = '$app:express-shipping';

function idKey(value) {
  if (!value) return '';
  const text = String(value);
  return text.slice(text.lastIndexOf('/') + 1);
}

function readConfig(entries) {
  const entry = entries.find(
    (e) => e.metafield.namespace === NAMESPACE && e.metafield.key === 'config',
  );
  if (!entry) return null;
  try {
    const parsed = JSON.parse(entry.metafield.value);
    const keywords = (parsed.keywords || [])
      .map((k) => String(k).trim().toLowerCase())
      .filter(Boolean);
    const excludeKeywords = (parsed.excludeKeywords || ['standard'])
      .map((k) => String(k).trim().toLowerCase())
      .filter(Boolean);
    return {
      enabled: parsed.enabled === true,
      keywords: keywords.length ? keywords : ['express'],
      excludeKeywords,
    };
  } catch {
    return null;
  }
}

function isExpressOption(option, config) {
  if (!option) return false;
  const text = `${option.title || ''} ${option.code || ''}`.toLowerCase();
  if (config.excludeKeywords.some((k) => text.includes(k))) return false;
  return config.keywords.some((k) => text.includes(k));
}

function isExpressSelected(groups, config) {
  return groups.some((group) => {
    if (!group.isDeliveryRequired) return false;
    const handle = group.selectedDeliveryOption?.handle;
    if (!handle) return false;
    const option = group.deliveryOptions.find((o) => o.handle === handle);
    return isExpressOption(option, config);
  });
}

function Extension() {
  const configEntries = useAppMetafields({
    type: 'shop',
    namespace: NAMESPACE,
    key: 'config',
  });
  const flagEntries = useAppMetafields({
    type: 'product',
    namespace: NAMESPACE,
    key: 'remove_on_express',
  });
  const lines = useCartLines();
  const groups = useDeliveryGroups();
  const applyCartLinesChange = useApplyCartLinesChange();

  const config = readConfig(configEntries);
  const flagged = new Set(
    flagEntries
      .filter((e) => e.metafield.value === 'true' || e.metafield.value === true)
      .map((e) => idKey(e.target.id)),
  );

  const expressActive = Boolean(
    config?.enabled && isExpressSelected(groups, config),
  );

  const attempted = useRef(new Set());
  const prevActive = useRef(false);
  const [notice, setNotice] = useState(null);

  if (prevActive.current && !expressActive) {
    attempted.current = new Set();
  }
  prevActive.current = expressActive;

  useEffect(() => {
    if (!expressActive) return;

    const targets = lines.filter(
      (line) =>
        flagged.has(idKey(line.merchandise?.product?.id)) &&
        !attempted.current.has(line.id),
    );
    if (targets.length === 0) return;

    targets.forEach((line) => attempted.current.add(line.id));

    (async () => {
      let removed = 0;
      for (const line of targets) {
        const result = await applyCartLinesChange({
          type: 'removeCartLine',
          id: line.id,
          quantity: line.quantity,
        });
        if (result.type === 'error') {
          attempted.current.delete(line.id);
          console.error('Express shipping: could not remove line', result);
        } else {
          removed += 1;
        }
      }
      if (removed > 0) {
        setNotice(
          `${removed} ${removed === 1 ? 'item is' : 'items are'} not available with express shipping and ${removed === 1 ? 'was' : 'were'} removed from your order.`,
        );
      }
    })();
  }, [expressActive, lines, flagEntries]);

  if (!notice) return null;

  return (
    <s-stack direction="block" gap="base">
      <s-banner heading="Express shipping selected" tone="warning">
        <s-text>{notice}</s-text>
      </s-banner>
    </s-stack>
  );
}
