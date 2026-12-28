import React from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Alert,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useActiveTheme } from '@/stores/theme';
import { GlassCard } from '@/components/ui/GlassCard';
import { GlassButton } from '@/components/ui/GlassButton';
import { Badge } from '@/components/ui/Badge';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { useIdeaDetail, useIdeaBranches, useDeleteIdea, useMarkIdeaUsed, useUpdateIdea } from '@/hooks/useIdeas';
import { notifySuccess, tapHeavy } from '@/lib/haptics';

export default function IdeaDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const ideaId = Number(id);
  const theme = useActiveTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();

  const { data: idea, isLoading } = useIdeaDetail(ideaId);
  const branchQuery = useIdeaBranches(ideaId);
  const branches = branchQuery.data?.pages.flatMap((page) => page.items) ?? [];
  const deleteIdea = useDeleteIdea();
  const markUsed = useMarkIdeaUsed();
  const updateIdea = useUpdateIdea();

  const handleDelete = () => {
    Alert.alert('Delete idea?', 'This cannot be undone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          await tapHeavy();
          const result = await deleteIdea.mutateAsync(ideaId);
          if (result && 'queuedOffline' in result) {
            Alert.alert('Deletion queued', 'This idea will be deleted when you reconnect.');
          }
          router.back();
        },
      },
    ]);
  };

  const handleToggleProfileVisibility = async () => {
    if (!idea) return;
    await updateIdea.mutateAsync({ id: ideaId, update: { isProfileVisible: !idea.isProfileVisible } });
    await notifySuccess();
  };

  const handleMarkUsed = async () => {
    await markUsed.mutateAsync({ id: ideaId });
    await notifySuccess();
  };

  if (isLoading || !idea) return <LoadingSpinner fullScreen />;

  return (
    <LinearGradient colors={theme.gradient} style={styles.root}>
      {/* Back button */}
      <View style={[styles.navBar, { paddingTop: insets.top + 8 }]}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
          <Text style={[styles.backText, { color: theme.accent }]}>← Back</Text>
        </TouchableOpacity>
        {!idea.isUsed && (
          <TouchableOpacity onPress={() => void handleMarkUsed()}>
            <Text style={[styles.markUsed, { color: theme.textMuted }]}>
              Mark used
            </Text>
          </TouchableOpacity>
        )}
      </View>

      <ScrollView
        contentContainerStyle={[
          styles.scroll,
          { paddingBottom: insets.bottom + 100 },
        ]}
        showsVerticalScrollIndicator={false}
      >
        {/* Title + status */}
        <View style={styles.titleRow}>
          <Text style={[styles.title, { color: theme.text }]}>{idea.title}</Text>
          {idea.isUsed && <Badge variant="success">Used</Badge>}
          {idea.branchCount > 0 && (
            <Badge variant="muted">{idea.branchCount} branches</Badge>
          )}
        </View>

        {/* Public profile sharing is opt-in per idea. */}
        <GlassCard style={styles.visibilityCard}>
          <View style={styles.visibilityRow}>
            <View style={styles.visibilityCopy}>
              <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Public profile</Text>
              <Text style={[styles.visibilityTitle, { color: theme.text }]}>
                {idea.isProfileVisible ? 'Visible on your profile' : 'Keep this idea private'}
              </Text>
              <Text style={[styles.visibilityHint, { color: theme.textMuted }]}>
                Only shared when your overall profile is public.
              </Text>
            </View>
            <TouchableOpacity
              accessibilityRole="switch"
              accessibilityState={{ checked: !!idea.isProfileVisible }}
              disabled={updateIdea.isPending}
              onPress={() => void handleToggleProfileVisibility()}
              style={[styles.visibilityToggle, { backgroundColor: idea.isProfileVisible ? theme.accent : theme.border }]}
            >
              <Text style={styles.visibilityToggleText}>{idea.isProfileVisible ? 'ON' : 'OFF'}</Text>
            </TouchableOpacity>
          </View>
        </GlassCard>

        {/* Fields */}
        {idea.insight && (
          <Field label="Insight" value={idea.insight} />
        )}
        {idea.origin && (
          <Field label="Origin" value={idea.origin} />
        )}
        {idea.notes && (
          <Field label="Notes" value={idea.notes} />
        )}
        {idea.videoEditingNotes && (
          <Field label="Video Notes" value={idea.videoEditingNotes} />
        )}

        {/* Branches */}
        {branches.length > 0 && (
          <View style={styles.section}>
            <Text style={[styles.sectionTitle, { color: theme.text }]}>
              Branches
            </Text>
            {branches.map((branch) => (
              <TouchableOpacity
                key={branch.id}
                activeOpacity={0.85}
                accessibilityRole="button"
                onPress={() => router.push({ pathname: '/(tabs)/ideas/[id]', params: { id: String(branch.id) } })}
              >
                <GlassCard style={styles.branchCard}>
                  <Text style={[styles.branchTitle, { color: theme.text }]}>
                    {branch.title}
                  </Text>
                  {branch.insight && (
                    <Text style={[styles.branchInsight, { color: theme.textMuted }]}>
                      {branch.insight}
                    </Text>
                  )}
                </GlassCard>
              </TouchableOpacity>
            ))}
            {branchQuery.hasNextPage && (
              <TouchableOpacity
                onPress={() => void branchQuery.fetchNextPage()}
                disabled={branchQuery.isFetchingNextPage}
                accessibilityRole="button"
                style={[styles.loadMoreBranches, { borderColor: theme.border }]}
              >
                <Text style={[styles.loadMoreBranchesText, { color: theme.accent }]}>
                  {branchQuery.isFetchingNextPage ? 'Loading…' : 'Load more branches'}
                </Text>
              </TouchableOpacity>
            )}
          </View>
        )}

        {/* Actions */}
        <GlassButton
          onPress={handleDelete}
          variant="danger"
          fullWidth
          style={styles.deleteBtn}
          loading={deleteIdea.isPending}
        >
          Delete Idea
        </GlassButton>
      </ScrollView>
    </LinearGradient>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  const theme = useActiveTheme();
  return (
    <GlassCard style={styles.field}>
      <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>{label}</Text>
      <Text style={[styles.fieldValue, { color: theme.text }]}>{value}</Text>
    </GlassCard>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  navBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingBottom: 8,
  },
  backBtn: { paddingVertical: 8 },
  backText: { fontSize: 17, fontWeight: '600' },
  markUsed: { fontSize: 14, fontWeight: '500' },
  scroll: { paddingHorizontal: 20, paddingTop: 8, gap: 12 },
  titleRow: { gap: 8, marginBottom: 4 },
  title: { fontSize: 26, fontWeight: '800', lineHeight: 32 },
  section: { gap: 10 },
  sectionTitle: { fontSize: 18, fontWeight: '700' },
  field: { gap: 4 },
  visibilityCard: { gap: 8 },
  visibilityRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  visibilityCopy: { flex: 1, gap: 4 },
  visibilityTitle: { fontSize: 15, fontWeight: '700' },
  visibilityHint: { fontSize: 12, lineHeight: 17 },
  visibilityToggle: { minWidth: 54, paddingHorizontal: 12, paddingVertical: 9, borderRadius: 20, alignItems: 'center' },
  visibilityToggleText: { color: '#FFFFFF', fontSize: 11, fontWeight: '800' },
  fieldLabel: { fontSize: 11, fontWeight: '700', letterSpacing: 1, textTransform: 'uppercase' },
  fieldValue: { fontSize: 15, lineHeight: 22 },
  branchCard: { gap: 4 },
  branchTitle: { fontSize: 15, fontWeight: '600' },
  branchInsight: { fontSize: 13 },
  loadMoreBranches: { alignSelf: 'flex-start', borderWidth: 1, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 10 },
  loadMoreBranchesText: { fontSize: 13, fontWeight: '700' },
  deleteBtn: { marginTop: 8 },
});
