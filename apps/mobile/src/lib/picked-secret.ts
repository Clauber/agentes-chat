import * as DocumentPicker from "expo-document-picker";
import { File } from "expo-file-system";
import { Platform } from "react-native";

let picking = false;

/**
 * Has the person pick a file with a password or a key in it, and hands `read` its copy, name and size. The system
 * copies what is picked into the app's folders, where it would stay until the phone wants the room: the copy goes once
 * it is read, or refused. An iPhone's is the picker's own, so a second one in the cache isn't asked for: nothing would
 * delete the first. Nothing is read when the person backs out, nor for a second tap with the picker already up.
 */
export async function pickSecretFile(read: (file: File, name: string, size: number) => unknown): Promise<void> {
  if (picking) return;
  picking = true;
  try {
    const copyToCacheDirectory = Platform.OS !== "ios";
    const res = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory, multiple: false });
    const picked = res.canceled ? null : res.assets[0];
    if (!picked) return;
    const file = new File(picked.uri);
    try {
      // Android may give no size: the copy's own says it.
      await read(file, picked.name, picked.size ?? file.size);
    } finally {
      if (file.exists) file.delete();
    }
  } finally {
    picking = false;
  }
}
