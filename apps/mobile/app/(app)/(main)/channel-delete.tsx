import { useLocalSearchParams } from "expo-router";
import { DeleteChannelScreen } from "@/features/chats/DeleteChannelScreen";

/** "Delete channel" (`?id=`), pushed over the archived channels. */
export default function ChannelDeleteRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <DeleteChannelScreen key={id} id={id} />;
}
