import * as DocumentPicker from "expo-document-picker";
import { useFailed } from "../routines/hooks";
import type { PhoneZip } from "./install";

/** A .zip from the phone's own files; null when none was picked, or when it couldn't be read (said here). */
export function usePickZip() {
  const failed = useFailed();
  return async (): Promise<PhoneZip | null> => {
    try {
      const { assets } = await DocumentPicker.getDocumentAsync({
        type: ["application/zip", "application/x-zip-compressed"],
        copyToCacheDirectory: true,
        multiple: false,
      });
      const file = assets?.[0];
      return file ? { uri: file.uri, name: file.name, ...(file.size === undefined ? {} : { size: file.size }) } : null;
    } catch (error) {
      failed(error);
      return null;
    }
  };
}
