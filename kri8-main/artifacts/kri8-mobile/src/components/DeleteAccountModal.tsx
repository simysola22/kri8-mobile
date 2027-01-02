import React from 'react';
import { Alert, KeyboardAvoidingView, Modal, Platform, StyleSheet, Text, TextInput, View } from 'react-native';
import { useAuth } from '@clerk/expo';
import { GlassButton } from '@/components/ui/GlassButton';
import { clearLocalAccountData, DELETE_CONFIRMATION, requestAccountDeletion } from '@/services/accountDeletion';
import { clearDeviceNotifications } from '@/services/NotificationService';
import { useActiveTheme } from '@/stores/theme';

interface DeleteAccountModalProps {
  visible: boolean;
  onClose: () => void;
  onDeleted: () => void;
}

export function DeleteAccountModal({ visible, onClose, onDeleted }: DeleteAccountModalProps) {
  const theme = useActiveTheme();
  const { getToken, signOut, userId } = useAuth();
  const [confirmation, setConfirmation] = React.useState('');
  const [error, setError] = React.useState('');
  const [isDeleting, setIsDeleting] = React.useState(false);
  const isConfirmed = confirmation.trim() === DELETE_CONFIRMATION;

  const close = () => {
    if (isDeleting) return;
    setConfirmation('');
    setError('');
    onClose();
  };

  const handleDelete = async () => {
    if (!isConfirmed || isDeleting || !userId) return;
    setIsDeleting(true);
    setError('');
    try {
      await requestAccountDeletion(getToken);
    } catch (err) {
      setError((err as Error).message);
      setIsDeleting(false);
      return;
    }

    clearLocalAccountData(userId);
    onDeleted();
    await clearDeviceNotifications();
    try {
      await signOut();
    } catch {
      setIsDeleting(false);
      Alert.alert('Account deleted', 'Close Kri8 and open it again to finish signing out.');
      return;
    }
    // Screens that were still open may have saved a last draft.
    clearLocalAccountData(userId);
    Alert.alert('Account deleted', 'Your Kri8 account and its content have been deleted.');
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={close}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.backdrop}
      >
        <View style={[styles.card, { backgroundColor: theme.bg, borderColor: theme.border }]}>
          <Text style={[styles.title, { color: theme.text }]} accessibilityRole="header">
            Delete your account?
          </Text>
          <Text style={[styles.body, { color: theme.textMuted }]}>
            Your profile, ideas, branches, notes and friends will be deleted. Messages you sent or
            received will also disappear for the other person. Changes waiting to sync will be lost.
            This cannot be undone.
          </Text>
          <Text style={[styles.label, { color: theme.text }]}>Type {DELETE_CONFIRMATION} to confirm</Text>
          <TextInput
            value={confirmation}
            onChangeText={(value) => {
              setConfirmation(value);
              setError('');
            }}
            editable={!isDeleting}
            autoCapitalize="characters"
            autoCorrect={false}
            accessibilityLabel={`Type ${DELETE_CONFIRMATION} to confirm`}
            style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.bgGlass }]}
          />
          {!!error && <Text style={styles.error} accessibilityRole="alert">{error}</Text>}
          <View style={styles.actions}>
            <GlassButton variant="secondary" onPress={close} disabled={isDeleting} style={styles.action}>
              Cancel
            </GlassButton>
            <GlassButton
              variant="danger"
              onPress={() => void handleDelete()}
              disabled={!isConfirmed}
              loading={isDeleting}
              style={styles.action}
            >
              Delete
            </GlassButton>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.68)', justifyContent: 'center', padding: 22 },
  card: { borderRadius: 24, borderWidth: 1, padding: 22, gap: 14 },
  title: { fontSize: 22, fontWeight: '800' },
  body: { fontSize: 14, lineHeight: 20 },
  label: { fontSize: 14, fontWeight: '700' },
  input: { borderWidth: 1, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 13, fontSize: 16 },
  error: { color: '#F87171', fontSize: 13, lineHeight: 18 },
  actions: { flexDirection: 'row', gap: 10 },
  action: { flex: 1 },
});
