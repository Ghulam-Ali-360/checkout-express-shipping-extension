import {render} from 'preact';
import {useEffect, useState} from 'preact/hooks';

const NS = '$app:express-shipping';
const CONFIG_KEY = 'config';
const FLAG_KEY = 'remove_on_express';
const BATCH = 25;

export default async () => {
  render(<Dashboard />, document.body);
};

async function gql(query, variables) {
  const result = await shopify.query(query, variables ? {variables} : undefined);
  if (result.errors && result.errors.length) {
    throw new Error(result.errors.map((e) => e.message).join('; '));
  }
  return result.data;
}

function parseList(text) {
  return [
    ...new Set(
      String(text || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  ];
}

async function chunked(items, fn) {
  for (let i = 0; i < items.length; i += BATCH) {
    await fn(items.slice(i, i + BATCH));
  }
}

function Dashboard() {
  const [loading, setLoading] = useState(true);
  const [shopId, setShopId] = useState(null);
  const [managed, setManaged] = useState([]);
  const [enabled, setEnabled] = useState(false);
  const [tagsText, setTagsText] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);

  useEffect(() => {
    (async () => {
      let cfg = {enabled: false, tags: [], managed: []};
      try {
        const data = await gql(`query {
          shop {
            id
            metafield(namespace: "${NS}", key: "${CONFIG_KEY}") { value }
          }
        }`);
        setShopId(data.shop.id);
        const raw = data.shop.metafield?.value;
        if (raw) {
          try {
            const parsed = JSON.parse(raw);
            cfg = {
              enabled: parsed.enabled === true,
              tags: Array.isArray(parsed.tags) ? parsed.tags : [],
              managed: Array.isArray(parsed.managed) ? parsed.managed : [],
            };
          } catch {
            cfg = {enabled: false, tags: [], managed: []};
          }
        }
        setEnabled(cfg.enabled);
        setTagsText(cfg.tags.join(', '));
        setManaged(cfg.managed);
      } catch (error) {
        setMessage({tone: 'critical', text: `Could not load settings: ${error.message}`});
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const selected = parseList(tagsText);

  async function fetchTagProducts(tags) {
    const found = new Map();
    for (const tag of tags) {
      let after = null;
      do {
        const data = await gql(
          `query($q: String!, $after: String) {
            products(first: 100, query: $q, after: $after) {
              pageInfo { hasNextPage endCursor }
              nodes { id title }
            }
          }`,
          {q: `tag:"${tag.replace(/"/g, '')}"`, after},
        );
        data.products.nodes.forEach((p) => found.set(p.id, p));
        after = data.products.pageInfo.hasNextPage
          ? data.products.pageInfo.endCursor
          : null;
      } while (after);
    }
    return [...found.values()];
  }

  async function save() {
    if (!shopId) return;
    setBusy(true);
    setMessage(null);
    try {
      const tags = parseList(tagsText);
      const matched = tags.length ? await fetchTagProducts(tags) : [];
      const desiredIds = matched.map((p) => p.id);
      const desiredSet = new Set(desiredIds);
      const toRemove = managed.filter((id) => !desiredSet.has(id));

      await chunked(desiredIds, (ids) =>
        gql(
          `mutation($m: [MetafieldsSetInput!]!) {
            metafieldsSet(metafields: $m) { userErrors { field message } }
          }`,
          {
            m: ids.map((id) => ({
              ownerId: id,
              namespace: NS,
              key: FLAG_KEY,
              type: 'boolean',
              value: 'true',
            })),
          },
        ),
      );

      if (toRemove.length) {
        await chunked(toRemove, (ids) =>
          gql(
            `mutation($m: [MetafieldIdentifierInput!]!) {
              metafieldsDelete(metafields: $m) { userErrors { field message } }
            }`,
            {m: ids.map((id) => ({ownerId: id, namespace: NS, key: FLAG_KEY}))},
          ),
        );
      }

      const newConfig = {
        enabled,
        keywords: ['express'],
        excludeKeywords: ['standard'],
        tags,
        products: [],
        managed: desiredIds,
      };

      await gql(
        `mutation($m: [MetafieldsSetInput!]!) {
          metafieldsSet(metafields: $m) { userErrors { field message } }
        }`,
        {
          m: [
            {
              ownerId: shopId,
              namespace: NS,
              key: CONFIG_KEY,
              type: 'json',
              value: JSON.stringify(newConfig),
            },
          ],
        },
      );

      setManaged(desiredIds);
      shopify.toast.show('Express shipping settings saved');
      setMessage({
        tone: 'success',
        text: `Saved. ${desiredIds.length} product(s) will be removed when an express shipping option is selected.`,
      });
    } catch (error) {
      setMessage({tone: 'critical', text: `Save failed: ${error.message}`});
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <s-page heading="Express Shipping">
        <s-section>
          <s-text>Loading settings…</s-text>
        </s-section>
      </s-page>
    );
  }

  return (
    <s-page heading="Express Shipping">
      <s-stack direction="block" gap="base">
        <s-banner tone={enabled ? 'success' : 'warning'}>
          <s-text>
            {enabled
              ? 'Express removal is ON. Products with the selected tags are removed at checkout when express shipping is selected.'
              : 'Express removal is OFF. Nothing will be removed at checkout until you enable it and save.'}
          </s-text>
        </s-banner>

        <s-section heading="General">
          <s-switch
            label="Remove products when express shipping is selected"
            checked={enabled}
            onChange={(event) => setEnabled(event.currentTarget.checked)}
          />
        </s-section>

        <s-section heading="Tags">
          <s-stack direction="block" gap="base">
            <s-text>
              Products carrying any selected tag are removed at checkout when an
              express shipping option is selected.
            </s-text>
            <s-text-field
              label="Tags (comma separated)"
              value={tagsText}
              details="Add one or more product tags. Every product with any of these tags will be flagged."
              onInput={(event) => setTagsText(event.currentTarget.value)}
            />
            {selected.length ? (
              <s-stack direction="inline" gap="small">
                {selected.map((tag) => (
                  <s-badge key={tag}>{tag}</s-badge>
                ))}
              </s-stack>
            ) : null}
          </s-stack>
        </s-section>

        <s-box padding="base">
          <s-button variant="primary" onClick={save} disabled={busy}>
            {busy ? 'Saving…' : 'Save'}
          </s-button>
        </s-box>

        {message ? (
          <s-banner tone={message.tone}>
            <s-text>{message.text}</s-text>
          </s-banner>
        ) : null}
      </s-stack>
    </s-page>
  );
}
