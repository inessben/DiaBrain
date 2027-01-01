import {
  LEGAL_DOCUMENTS,
  LEGAL_VERSION_LABEL,
  getLegalDocument,
  legalDraftNotice,
  legalMissing,
  legalParts,
  type LegalId,
} from '@diabrain/core';
import { StyleSheet, Text, View } from 'react-native';
import { type } from '../theme';
import { Page } from './screen';
import { LinkRow, Notice, Subtitle, useStyles } from './ui';

/** Passage à compléter mis en évidence, pour qu'aucun ne soit publié sans être vu. */
function Rich({ children, bullet }: { children: string; bullet?: boolean }) {
  const { s, colors } = useStyles();
  const body = (
    <Text style={[s.text, bullet && s.flex]}>
      {legalParts(children).map((part, i) => (
        <Text
          key={i}
          style={part.missing && [styles.missing, { backgroundColor: colors.tintStrong }]}
        >
          {part.text}
        </Text>
      ))}
    </Text>
  );
  if (!bullet) return body;
  return (
    <View style={styles.item}>
      <View style={[styles.dot, { backgroundColor: colors.ink }]} />
      {body}
    </View>
  );
}

export function LegalScreen({ id }: { id: LegalId }) {
  const { s } = useStyles();
  const doc = getLegalDocument(id);
  const missing = legalMissing(doc);
  return (
    <Page title={doc.title}>
      <Text style={s.text}>{doc.summary}</Text>
      <Text style={s.soft}>{LEGAL_VERSION_LABEL}</Text>
      {missing > 0 && <Notice>{legalDraftNotice(missing)}</Notice>}
      {doc.sections.map((section) => (
        <View key={section.id} style={styles.section}>
          <Subtitle>{section.title}</Subtitle>
          {section.text?.map((t) => (
            <Rich key={t}>{t}</Rich>
          ))}
          {section.list?.map((t) => (
            <Rich key={t} bullet>
              {t}
            </Rich>
          ))}
          {section.after?.map((t) => (
            <Rich key={t}>{t}</Rich>
          ))}
        </View>
      ))}
    </Page>
  );
}

export const LegalLinks = ({ only }: { only?: readonly LegalId[] }) =>
  LEGAL_DOCUMENTS.filter((d) => !only || only.includes(d.id)).map((d) => (
    <LinkRow key={d.id} label={d.title} href={d.path} />
  ));

const styles = StyleSheet.create({
  section: { gap: 16, marginTop: 16 },
  item: { flexDirection: 'row', gap: 12 },
  dot: { width: 6, height: 6, borderRadius: 3, marginTop: 10 },
  missing: { fontFamily: type.strong.fontFamily, textDecorationLine: 'underline' },
});
