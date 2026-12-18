import { DELETE_WITH_PINS_WORDS, type PostDraft, postHasPinsOut } from '@skating/core';
import { Alert } from 'react-native';

/**
 * Delete a Post draft — after saying so first when open water or thin ice it marked is already on
 * the map (B07): deleting the draft doesn't take that down, and the person hears how it comes off.
 */
export function confirmDraftDelete(draft: PostDraft, remove: () => void): void {
  if (!postHasPinsOut(draft)) {
    remove();
    return;
  }
  Alert.alert('Delete this post?', DELETE_WITH_PINS_WORDS, [
    { text: 'Keep it', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: remove },
  ]);
}
