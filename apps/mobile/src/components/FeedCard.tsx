import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import { faStar } from '@fortawesome/sharp-solid-svg-icons';
import { buildFeedCardView, CONFLICTING_LABEL, type FeedCardData } from '@skating/core';
import { Image, ScrollView } from 'react-native';
import { Text, useTheme, XStack, YStack } from 'tamagui';
import { useUnits } from '../lib/unitsStore';
import { recordedOn, withCredit } from '../lib/watchSkates';
import { BodySilhouette } from './BodySilhouette';
import { Badge } from './detailUi';
import { BlockedChip } from './SafetyControls';
import { TrustAvatar } from './TrustDisplay';

/** Max chips shown on a card before we stop (the drawer shows the full breakdown). */
const MAX_CHIPS = 4;

/**
 * A single newsfeed card (Phase 05) — the mobile mirror of web's `FeedCard`. Body name +
 * point-derived location, skate-end relative time, quality + ice/surface chips, a horizontal photo
 * thumbnail carousel, and blocked-author de-emphasis (D3: a block never hides the report, only dims
 * the author line + adds a "Blocked" chip). The whole card is pressable → opens the report
 * bottom-sheet, preserving the feed scroll position. Pure/presentational — the container maps
 * `FeedCardData` → view-model via `buildFeedCardView` and wires `onOpen`.
 */
export function FeedCard({
  data,
  now,
  onOpen,
  nested = false,
  legCredit,
}: {
  data: FeedCardData;
  now: number;
  onOpen: () => void;
  /**
   * Inside a `PostCard` (A10 / D186): no frame of its own and no author line — the Post already
   * said who and when, and the frame is the Post's. Standing alone, the card is what it always was.
   */
  nested?: boolean;
  /**
   * Inside a `PostCard`: the device credit this report names itself, when the Post's byline above
   * didn't already (B09 §6.2). Standing alone, the card puts its own credit on its author line.
   */
  legCredit?: string | undefined;
}) {
  const card = buildFeedCardView(data, now, useUnits());
  const chips = card.chips.slice(0, MAX_CHIPS);
  const theme = useTheme();

  return (
    <YStack
      gap="2"
      padding="3"
      borderWidth={nested ? 0 : 1}
      borderColor="border"
      borderRadius="4"
      backgroundColor={nested ? 'transparent' : 'surface'}
      opacity="press:0.7"
      onPress={onOpen}
    >
      <XStack justifyContent="space-between" gap="3" alignItems="flex-start">
        <YStack flex={1}>
          {/* The star sits beside the name rather than inside it: RN <Text> can only host text and
              inline images, and FontAwesome renders an SVG. Shrinking the label instead of the icon
              keeps the truncation on the long name, where it belongs. */}
          <XStack alignItems="center" gap="1-5">
            {card.isFavorite ? (
              <FontAwesomeIcon icon={faStar} color={theme.primary?.val} size={12} />
            ) : null}
            <Text color="foreground" fontWeight="600" numberOfLines={1} flexShrink={1}>
              {card.locationPrimary}
            </Text>
          </XStack>
          {card.locationSecondary ? (
            <Text color="foregroundMuted" fontSize={13} numberOfLines={1}>
              {card.locationSecondary}
            </Text>
          ) : null}
          {/* D87's third surface — beside the drive time, never folded into it (D72 amendment). */}
          {card.isHikeIn ? (
            <Text color="foregroundMuted" fontSize={12}>
              Hike-in
            </Text>
          ) : null}
        </YStack>
        {/* The right column: when, and where on the lake (A10 §12.3) — the silhouette carries the
            put-in, the skate and the chips' `where`, so the card shows the shape of the day without
            a map. Absent on a body with no usable outline, and on a cached card from before it. */}
        <YStack alignItems="flex-end" gap="1">
          <Text color="foregroundMuted" fontSize={12}>
            {card.relativeTime}
            {card.edited ? ' · edited' : ''}
          </Text>
          {data.silhouette ? <BodySilhouette data={data.silhouette} size={56} /> : null}
        </YStack>
      </XStack>

      {nested ? (
        card.durationLabel || legCredit ? (
          <Text color="foregroundMuted" fontSize={13}>
            {[
              card.durationLabel ? `on the ice ${card.durationLabel}` : null,
              legCredit ? recordedOn(legCredit) : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </Text>
        ) : null
      ) : (
        <XStack gap="1-5" alignItems="center" flexWrap="wrap">
          <TrustAvatar
            displayName={card.author.displayName}
            imageUrl={card.author.profileImageUrl}
            trustClass={card.author.trustClass}
            size={20}
          />
          <Text color={card.blocked ? 'foregroundMuted' : 'foreground'} fontSize={13}>
            {/* The device credit rides the author's name while the track is drawn (B09 §6.2). */}
            by {withCredit(card.author.displayName, data.silhouette?.pathCredit)}
          </Text>
          {card.blocked ? <BlockedChip /> : null}
          {card.durationLabel ? (
            <Text color="foregroundMuted" fontSize={13}>
              · on the ice {card.durationLabel}
            </Text>
          ) : null}
        </XStack>
      )}

      {card.accidentLabel ||
      card.suitabilityLabel ||
      card.thinIceLabel ||
      card.hazardLabels.length > 0 ||
      card.qualityLabel ||
      card.vantageLabel ||
      card.sightingLabels.length > 0 ||
      card.conflicting ||
      chips.length > 0 ? (
        <XStack gap="1-5" flexWrap="wrap" alignItems="center">
          {/* Someone went through (D503): first, whatever else the report says. */}
          {card.accidentLabel ? <Badge tone="danger">{card.accidentLabel}</Badge> : null}
          {/* The who-claim leads (D3 / D190): "Don't go" before "Great", in the warning treatment. */}
          {card.suitabilityLabel ? (
            <Badge tone={card.isDontGo ? 'danger' : 'solid'}>{card.suitabilityLabel}</Badge>
          ) : null}
          {/* The thin-ice mark (D502), before "Great": the surface can be wonderful and the risk high. */}
          {card.thinIceLabel ? <Badge tone="warning">{card.thinIceLabel}</Badge> : null}
          {/* What else they marked there that day (D657): the worst named, the rest counted. */}
          {card.hazardLabels.map((label) => (
            <Badge key={label} tone="warning">
              {label}
            </Badge>
          ))}
          {card.qualityLabel ? <Badge tone="solid">{card.qualityLabel}</Badge> : null}
          {/* Provenance a reader needs (D191): only off the ice, where it changes how a chip reads. */}
          {card.vantageLabel ? <Badge>{card.vantageLabel}</Badge> : null}
          {card.sightingLabels.map((label) => (
            <Badge key={label}>{label}</Badge>
          ))}
          {card.conflicting ? <Badge>{CONFLICTING_LABEL}</Badge> : null}
          {chips.map((chip) => (
            <Badge key={chip}>{chip}</Badge>
          ))}
        </XStack>
      ) : null}

      {/* Both figures, where a reading is under the one the reader asked for (D676). */}
      {card.thicknessSpread ? (
        <Text color="foreground" fontSize={13}>
          {card.thicknessSpread}
        </Text>
      ) : null}

      {card.photoThumbUrls.length > 0 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          <XStack gap="2">
            {card.photoThumbUrls.map((url) => (
              <Image
                key={url}
                source={{ uri: url }}
                style={{ width: 80, height: 80, borderRadius: 8 }}
                accessibilityLabel="Report photo"
              />
            ))}
          </XStack>
        </ScrollView>
      ) : null}
    </YStack>
  );
}
