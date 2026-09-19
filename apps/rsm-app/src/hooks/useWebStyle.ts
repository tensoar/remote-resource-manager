import {Platform, useWindowDimensions} from "react-native";

export default function useWebStyle(breakpoint: number = 768): boolean {
    const { width } = useWindowDimensions();
    return Platform.OS === 'web' && width >= breakpoint;
}