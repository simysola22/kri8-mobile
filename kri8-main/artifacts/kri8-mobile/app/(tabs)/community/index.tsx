import React from 'react';
import {
  Alert,
  View,
  Text,
  StyleSheet,
  FlatList,
  TextInput,
  TouchableOpacity,
  RefreshControl,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Link } from 'expo-router';
import { useActiveTheme } from '@/stores/theme';
import { GlassCard } from '@/components/ui/GlassCard';
import { Avatar } from '@/components/ui/Avatar';
import { Badge } from '@/components/ui/Badge';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import {
  useFriends,
  useRespondToFriendRequest,
  useConversations,
  useSearchUsers,
  useSendFriendRequest,
  useRemoveFriend,
  useBlockUser,
  useBlockedUsers,
  useUnblockUser,
} from '@/hooks/useSocial';
import { tapMedium } from '@/lib/haptics';
import type { Conversation, UserPublic, FriendRequest } from '@/types';

export default function CommunityScreen() {
  const theme = useActiveTheme();
  const insets = useSafeAreaInsets();
  const {
    data: friends,
    isLoading,
    isError: isFriendsError,
    error: friendsError,
    refetch,
    isRefetching,
    hasNextPage: hasMoreFriends,
    isFetchingNextPage: isLoadingMoreFriends,
    fetchNextPage: loadMoreFriends,
  } = useFriends();
  const {
    data: conversations,
    isLoading: isConversationsLoading,
    isError: isConversationsError,
    error: conversationsError,
    refetch: refetchConversations,
    hasNextPage: hasMoreConversations,
    isFetchingNextPage: isLoadingMoreConversations,
    fetchNextPage: loadMoreConversations,
  } = useConversations();
  const [search, setSearch] = React.useState('');
  const {
    data: searchResults = [],
    isLoading: isSearching,
    isFetching: isSearchFetching,
    isError: isSearchError,
    error: searchError,
  } =
    useSearchUsers(search);
  const sendRequest = useSendFriendRequest();
  const respond = useRespondToFriendRequest();
  const removeFriend = useRemoveFriend();
  const blockUser = useBlockUser();
  const {
    data: blockedUsers = [],
    hasNextPage: hasMoreBlockedUsers,
    isFetchingNextPage: isLoadingMoreBlockedUsers,
    fetchNextPage: loadMoreBlockedUsers,
  } = useBlockedUsers();
  const unblockUser = useUnblockUser();

  const pendingRequests = friends?.pendingReceived ?? [];
  const friendIds = new Set((friends?.friends ?? []).map((user) => user.id));
  const pendingSentIds = new Set(
    (friends?.pendingSent ?? [])
      .map((request) => request.addressee?.id ?? request.addresseeId)
      .filter((id): id is number => typeof id === 'number'),
  );
  const pendingReceivedIds = new Set(
    (friends?.pendingReceived ?? [])
      .map((request) => request.requester?.id ?? request.requesterId)
      .filter((id): id is number => typeof id === 'number'),
  );

  const getFriendState = (userId: number): 'friend' | 'pending' | 'add' => {
    if (friendIds.has(userId)) return 'friend';
    if (pendingSentIds.has(userId) || pendingReceivedIds.has(userId)) return 'pending';
    return 'add';
  };

  const handleRemoveFriend = (user: UserPublic) => {
    Alert.alert(
      'Remove friend?',
      `Remove ${user.name ?? user.username ?? 'this person'} from your friends? You can send a new request later.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: () => removeFriend.mutate(user.id, {
            onError: (error) => Alert.alert('Could not remove friend', getErrorMessage(error)),
          }),
        },
      ],
    );
  };

  const handleBlockUser = (user: UserPublic) => {
    Alert.alert(
      'Block user?',
      `Block ${user.name ?? user.username ?? 'this person'}? They will no longer be able to friend or message you, and existing friendship will end.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Block',
          style: 'destructive',
          onPress: () => blockUser.mutate(user.id, {
            onError: (error) => Alert.alert('Could not block user', getErrorMessage(error)),
          }),
        },
      ],
    );
  };

  const handleSendRequest = async (user: UserPublic) => {
    try {
      await sendRequest.mutateAsync(user.id);
      Alert.alert('Request sent', `Your request to ${user.name ?? user.username ?? 'this user'} was sent.`);
    } catch (error) {
      Alert.alert('Could not send request', getErrorMessage(error));
    }
  };

  return (
    <LinearGradient colors={theme.gradient} style={styles.root}>
      <FlatList
        data={friends?.friends ?? []}
        keyExtractor={(item) => String(item.id)}
        contentContainerStyle={[
          styles.list,
           { paddingTop: insets.top + 24, paddingBottom: insets.bottom + 112 },
        ]}
        refreshControl={
          <RefreshControl
            refreshing={isRefetching}
            onRefresh={() => void refetch()}
            tintColor={theme.accent}
          />
        }
        showsVerticalScrollIndicator={false}
        ListHeaderComponent={
          <>
            <Text style={[styles.title, { color: theme.text }]}>Community</Text>

            <View style={styles.discoverSection}>
              <Text style={[styles.sectionTitle, { color: theme.text }]}>
                Discover people
              </Text>
              <TextInput
                value={search}
                onChangeText={setSearch}
                placeholder="Search by name or username"
                placeholderTextColor={theme.textFaint}
                autoCapitalize="none"
                autoCorrect={false}
                style={[
                  styles.searchInput,
                  {
                    color: theme.text,
                    borderColor: search ? theme.borderActive : theme.border,
                    backgroundColor: theme.bgGlass,
                  },
                ]}
              />
              {search.trim().length >= 2 && (
                <View style={styles.searchResults}>
                  {(isSearching || isSearchFetching) && <LoadingSpinner />}
                  {isSearchError && (
                    <Text style={[styles.helperText, { color: theme.text }]}>
                      {getErrorMessage(searchError, 'Could not search users. Please try again.')}
                    </Text>
                  )}
                  {!isSearching && !isSearchFetching && !isSearchError && searchResults.length === 0 && (
                    <Text style={[styles.helperText, { color: theme.textMuted }]}>
                      No matching users yet.
                    </Text>
                  )}
                  {searchResults.map((user) => (
                    <DiscoverRow
                      key={user.id}
                      user={user}
                      state={getFriendState(user.id)}
                      onAdd={() => void handleSendRequest(user)}
                      onBlock={() => handleBlockUser(user)}
                      disabled={sendRequest.isPending || blockUser.isPending}
                    />
                  ))}
                </View>
              )}
            </View>

            {/* Pending requests */}
            {pendingRequests.length > 0 && (
              <View style={styles.section}>
                <Text style={[styles.sectionTitle, { color: theme.text }]}>
                  Friend Requests{' '}
                  <Badge variant="accent">{pendingRequests.length}</Badge>
                </Text>
                {pendingRequests.map((req) => (
                  <RequestCard
                    key={req.id}
                    request={req}
                    onAccept={async () => {
                      await tapMedium();
                      await respond.mutateAsync({ requestId: req.id, status: 'accepted' });
                    }}
                    onReject={() =>
                      respond.mutate({ requestId: req.id, status: 'rejected' })
                    }
                  />
                ))}
              </View>
            )}

            <Text style={[styles.sectionTitle, { color: theme.text }]}>
              Conversations
            </Text>
            {isConversationsLoading && <LoadingSpinner />}
            {isConversationsError && (
              <View style={styles.inlineError}>
                <Text style={[styles.helperText, { color: theme.text }]}>
                  {getErrorMessage(conversationsError, 'Could not load conversations.')}
                </Text>
                <TouchableOpacity onPress={() => void refetchConversations()}>
                  <Text style={[styles.retryText, { color: theme.accent }]}>Retry</Text>
                </TouchableOpacity>
              </View>
            )}
            {!isConversationsLoading && !isConversationsError && conversations?.map((conversation) => (
              <ConversationRow key={conversation.partner.id} conversation={conversation} />
            ))}
            {!isConversationsLoading && !isConversationsError && conversations?.length === 0 && (
              <Text style={[styles.helperText, { color: theme.textMuted }]}>
                Your conversations will appear here.
              </Text>
            )}
            {hasMoreConversations && (
              <TouchableOpacity
                onPress={() => void loadMoreConversations()}
                disabled={isLoadingMoreConversations}
                accessibilityRole="button"
                style={[styles.loadMoreButton, { borderColor: theme.border }]}
              >
                <Text style={[styles.loadMoreText, { color: theme.accent }]}>
                  {isLoadingMoreConversations ? 'Loading…' : 'Load more conversations'}
                </Text>
              </TouchableOpacity>
            )}

            <Text style={[styles.sectionTitle, { color: theme.text }]}>
              Friends
            </Text>
            {isLoading && <LoadingSpinner style={{ marginTop: 24 }} />}
            {isFriendsError && (
              <View style={styles.inlineError}>
                <Text style={[styles.helperText, { color: theme.text }]}>
                  {getErrorMessage(friendsError, 'Could not load friends.')}
                </Text>
                <TouchableOpacity onPress={() => void refetch()}>
                  <Text style={[styles.retryText, { color: theme.accent }]}>Retry</Text>
                </TouchableOpacity>
              </View>
            )}
            {hasMoreFriends && (
              <TouchableOpacity
                onPress={() => void loadMoreFriends()}
                disabled={isLoadingMoreFriends}
                accessibilityRole="button"
                style={[styles.loadMoreButton, { borderColor: theme.border }]}
              >
                <Text style={[styles.loadMoreText, { color: theme.accent }]}>
                  {isLoadingMoreFriends ? 'Loading…' : 'Load more friends and requests'}
                </Text>
              </TouchableOpacity>
            )}
          </>
        }
        renderItem={({ item }) => <FriendRow user={item} onRemove={() => handleRemoveFriend(item)} onBlock={() => handleBlockUser(item)} />}
        ListFooterComponent={
          blockedUsers.length > 0 ? (
            <View style={styles.blockedSection}>
              <Text style={[styles.sectionTitle, { color: theme.text }]}>Blocked accounts</Text>
              {blockedUsers.map((user) => (
                <BlockedRow
                  key={user.id}
                  user={user}
                  onUnblock={() => unblockUser.mutate(user.id, {
                    onError: (error) => Alert.alert('Could not unblock user', getErrorMessage(error)),
                  })}
                />
              ))}
              {hasMoreBlockedUsers && (
                <TouchableOpacity
                  onPress={() => void loadMoreBlockedUsers()}
                  disabled={isLoadingMoreBlockedUsers}
                  accessibilityRole="button"
                  style={[styles.loadMoreButton, { borderColor: theme.border }]}
                >
                  <Text style={[styles.loadMoreText, { color: theme.accent }]}>
                    {isLoadingMoreBlockedUsers ? 'Loading…' : 'Load more blocked accounts'}
                  </Text>
                </TouchableOpacity>
              )}
            </View>
          ) : null
        }
        ListEmptyComponent={
          !isLoading && !isFriendsError ? (
            <View style={styles.empty}>
              <Text style={styles.emptyIcon}>◎</Text>
              <Text style={[styles.emptyText, { color: theme.textMuted }]}>
                No friends yet
              </Text>
            </View>
          ) : null
        }
      />
    </LinearGradient>
  );
}

function BlockedRow({ user, onUnblock }: { user: UserPublic; onUnblock: () => void }) {
  const theme = useActiveTheme();
  return (
    <GlassCard style={styles.blockedRow}>
      <Avatar uri={user.avatarUrl} name={user.name ?? user.username} size="sm" />
      <View style={styles.friendInfo}>
        <Text style={[styles.friendName, { color: theme.text }]} numberOfLines={1}>
          {user.name ?? user.username ?? 'Unknown'}
        </Text>
        {user.username && <Text style={[styles.friendUsername, { color: theme.textMuted }]}>@{user.username}</Text>}
      </View>
      <TouchableOpacity onPress={onUnblock} style={styles.removeFriendButton}>
        <Text style={[styles.removeFriendText, { color: theme.accent }]}>Unblock</Text>
      </TouchableOpacity>
    </GlassCard>
  );
}

function FriendRow({ user, onRemove, onBlock }: { user: UserPublic; onRemove: () => void; onBlock: () => void }) {
  const theme = useActiveTheme();
  return (
    <GlassCard style={styles.friendCard}>
      <Link href={`/(tabs)/community/messages/${user.id}`} asChild>
        <TouchableOpacity style={styles.friendIdentity} activeOpacity={0.85}>
          <Avatar uri={user.avatarUrl} name={user.name ?? user.username} size="md" />
          <View style={styles.friendInfo}>
            <Text style={[styles.friendName, { color: theme.text }]} numberOfLines={1} ellipsizeMode="tail">
              {user.name ?? user.username ?? 'Unknown'}
            </Text>
            {user.username && (
              <Text style={[styles.friendUsername, { color: theme.textMuted }]} numberOfLines={1} ellipsizeMode="tail">
                @{user.username}
              </Text>
            )}
          </View>
          <Text style={[styles.arrow, { color: theme.textFaint }]}>→</Text>
        </TouchableOpacity>
      </Link>
      <View style={styles.friendActions}>
        <TouchableOpacity onPress={onRemove} accessibilityRole="button" accessibilityLabel={`Remove ${user.name ?? user.username ?? 'friend'}`} style={styles.removeFriendButton}>
          <Text style={[styles.removeFriendText, { color: theme.textMuted }]}>Remove</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={onBlock} accessibilityRole="button" accessibilityLabel={`Block ${user.name ?? user.username ?? 'friend'}`} style={styles.removeFriendButton}>
          <Text style={[styles.removeFriendText, { color: '#F87171' }]}>Block</Text>
        </TouchableOpacity>
      </View>
    </GlassCard>
  );
}

function RequestCard({
  request,
  onAccept,
  onReject,
}: {
  request: FriendRequest;
  onAccept: () => void;
  onReject: () => void | Promise<void>;
}) {
  const theme = useActiveTheme();
  const requester = request.requester;
  return (
    <GlassCard style={styles.requestCard}>
      <View style={styles.requestIdentity}>
        <Avatar
          uri={requester?.avatarUrl}
          name={requester?.name ?? requester?.username ?? 'User'}
          size="sm"
        />
        <Text style={[styles.requestText, { color: theme.text }]}>
          {requester?.name ?? requester?.username ?? `User #${request.requesterId ?? 'unknown'}`}
          {' wants to connect'}
        </Text>
      </View>
      <View style={styles.requestActions}>
        <TouchableOpacity
          onPress={onAccept}
          style={[styles.acceptBtn, { backgroundColor: theme.accentSoft }]}
        >
          <Text style={[styles.acceptText, { color: theme.accent }]}>Accept</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={onReject}>
          <Text style={[styles.rejectText, { color: theme.textMuted }]}>Decline</Text>
        </TouchableOpacity>
      </View>
    </GlassCard>
  );
}

function DiscoverRow({
  user,
  state,
  onAdd,
  onBlock,
  disabled,
}: {
  user: UserPublic;
  state: 'friend' | 'pending' | 'add';
  onAdd: () => void;
  onBlock: () => void;
  disabled: boolean;
}) {
  const theme = useActiveTheme();
  const identity = (
    <>
      <Avatar uri={user.avatarUrl} name={user.name ?? user.username} size="sm" />
      <View style={styles.discoverInfo}>
         <Text style={[styles.friendName, { color: theme.text }]} numberOfLines={1} ellipsizeMode="tail">
          {user.name ?? user.username ?? 'Unknown'}
        </Text>
        {user.username && (
           <Text style={[styles.friendUsername, { color: theme.textMuted }]} numberOfLines={1} ellipsizeMode="tail">
            @{user.username}
          </Text>
        )}
      </View>
    </>
  );

  return (
    <GlassCard noPadding style={styles.discoverCard}>
      {user.username ? (
        <Link href={`/(tabs)/profile/${user.username}`} asChild>
          <TouchableOpacity style={styles.discoverIdentity} activeOpacity={0.85}>
            {identity}
          </TouchableOpacity>
        </Link>
      ) : (
        <View style={styles.discoverIdentity}>{identity}</View>
      )}
      <TouchableOpacity
        onPress={onBlock}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel={`Block ${user.name ?? user.username ?? 'user'}`}
        style={styles.blockButton}
      >
        <Text style={[styles.blockButtonText, { color: theme.textMuted }]}>Block</Text>
      </TouchableOpacity>
      <TouchableOpacity
        onPress={onAdd}
        disabled={disabled || state !== 'add'}
        accessibilityRole="button"
        accessibilityLabel={
          state === 'friend'
            ? `${user.name ?? user.username ?? 'User'} is already a friend`
            : state === 'pending'
              ? `Friend request to ${user.name ?? user.username ?? 'user'} is pending`
              : `Add ${user.name ?? user.username ?? 'user'} as a friend`
        }
        accessibilityState={{ disabled: disabled || state !== 'add' }}
        style={[
          styles.requestButton,
          { backgroundColor: state === 'add' ? theme.accentSoft : theme.bgGlass },
        ]}
      >
        <Text
          style={[
            styles.requestButtonText,
            { color: state === 'add' ? theme.accent : theme.textMuted },
          ]}
        >
          {state === 'friend' ? 'Friend' : state === 'pending' ? 'Pending' : 'Add'}
        </Text>
      </TouchableOpacity>
    </GlassCard>
  );
}

function ConversationRow({ conversation }: { conversation: Conversation }) {
  const theme = useActiveTheme();
  const partner = conversation.partner;
  return (
    <Link href={`/(tabs)/community/messages/${partner.id}`} asChild>
      <TouchableOpacity activeOpacity={0.85}>
        <GlassCard style={styles.conversationCard}>
          <Avatar uri={partner.avatarUrl} name={partner.name ?? partner.username} size="md" />
          <View style={styles.conversationInfo}>
            <Text style={[styles.friendName, { color: theme.text }]}>
              {partner.name ?? partner.username ?? 'Unknown'}
            </Text>
            <Text style={[styles.messagePreview, { color: theme.textMuted }]} numberOfLines={1}>
              {conversation.lastMessage.content}
            </Text>
          </View>
          {conversation.unreadCount > 0 && (
            <Badge variant="accent">{conversation.unreadCount}</Badge>
          )}
          <Text style={[styles.arrow, { color: theme.textFaint }]}>→</Text>
        </GlassCard>
      </TouchableOpacity>
    </Link>
  );
}

function getErrorMessage(error: unknown, fallback = 'Please try again.'): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  list: { paddingHorizontal: 22, gap: 14 },
  title: { fontSize: 34, fontWeight: '800', letterSpacing: -1.1, marginBottom: 14 },
  discoverSection: { gap: 10, marginBottom: 4 },
  searchInput: {
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 16,
    paddingVertical: 13,
    fontSize: 15,
  },
  searchResults: { gap: 10 },
  helperText: { fontSize: 14, lineHeight: 20 },
  loadMoreButton: { alignSelf: 'flex-start', borderWidth: 1, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 10, marginTop: 4 },
  loadMoreText: { fontSize: 13, fontWeight: '700' },
  inlineError: { gap: 8, marginBottom: 4 },
  retryText: { fontSize: 14, fontWeight: '700' },
  section: { gap: 12, marginBottom: 12 },
  sectionTitle: { fontSize: 20, fontWeight: '700', marginBottom: 6 },
  discoverCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 70,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 18,
  },
  discoverIdentity: { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 12 },
  discoverInfo: { flexGrow: 1, flexShrink: 1, flexBasis: 0, width: 0, minWidth: 0, gap: 4 },
  requestButton: { flexGrow: 0, flexShrink: 0, minWidth: 68, alignItems: 'center', paddingHorizontal: 14, paddingVertical: 9, borderRadius: 20 },
  requestButtonText: { fontSize: 13, fontWeight: '700' },
  conversationCard: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 78 },
  conversationInfo: { flex: 1, gap: 4 },
  messagePreview: { fontSize: 13, lineHeight: 18 },
  friendCard: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 82 },
  blockedSection: { gap: 10, marginTop: 22 },
  blockedRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64 },
  friendIdentity: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 14, minWidth: 0 },
  friendActions: { alignItems: 'flex-end', gap: 2 },
  removeFriendButton: { paddingHorizontal: 8, paddingVertical: 5 },
  removeFriendText: { fontSize: 11, fontWeight: '700' },
  blockButton: { paddingHorizontal: 8, paddingVertical: 8 },
  blockButtonText: { fontSize: 12, fontWeight: '700' },
  friendInfo: { flex: 1, gap: 5 },
  friendName: { fontSize: 17, fontWeight: '600' },
  friendUsername: { fontSize: 14 },
  arrow: { fontSize: 20 },
  requestCard: { gap: 12 },
  requestIdentity: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  requestText: { flex: 1, fontSize: 15, lineHeight: 21 },
  requestActions: { flexDirection: 'row', gap: 14, alignItems: 'center' },
  acceptBtn: { paddingHorizontal: 18, paddingVertical: 10, borderRadius: 22 },
  acceptText: { fontSize: 14, fontWeight: '700' },
  rejectText: { fontSize: 14 },
  empty: { alignItems: 'center', paddingTop: 76, gap: 14 },
  emptyIcon: { fontSize: 42, lineHeight: 48 },
  emptyText: { fontSize: 16, lineHeight: 22 },
});
