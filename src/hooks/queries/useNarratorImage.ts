import { useQuery } from '@tanstack/react-query';
import { getAuthorImageUrl } from '../../services/auth';

// A narrator's picture (stored under narrators/). Same signed CDN link as an author's.
export function useNarratorImage(path: string | null | undefined) {
  return useQuery({
    queryKey: ['narratorImage', 'cdn', path],
    queryFn: () => getAuthorImageUrl(path!),
    enabled: !!path && path.startsWith('narrators/'),
    staleTime: 1000 * 60 * 40,
    gcTime: 1000 * 60 * 60 * 24 * 7,
  });
}
