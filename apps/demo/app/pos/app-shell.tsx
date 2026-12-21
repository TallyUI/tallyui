import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Stack, useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import {
  AppShell,
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  RegisterBar,
  Text,
} from '@tallyui/components';
import { DEMO_NAV } from '../../lib/demo-nav';
import { useDemoRegister } from '../../lib/use-demo-register';
import demoPackage from '../../package.json';

// The demo app's own version from package.json, drawn as v2 draws its app version at the rail foot.
const APP_VERSION = demoPackage.version;

export default function AppShellScreen() {
  const [active, setActive] = useState('pos');
  const overlay = useLocalSearchParams<{ overlay?: string }>().overlay === '1';
  const [open, setOpen] = useState(false);
  const router = useRouter();
  // POS leads back to the demo index and the other items still switch the shell's own page.
  const onNavigate = (id: string) => {
    if (id === 'pos') router.replace('/pos');
    else setActive(id);
  };
  const { register, ready } = useDemoRegister({});
  const page = DEMO_NAV.find((item) => item.id === active)?.label;
  const navigation = useNavigation();
  useEffect(() => {
    // v2's drawer screens draw no navigator header, so the root stack's `pos` header is hidden while the shell shows.
    const parent = navigation.getParent();
    parent?.setOptions({ headerShown: false });
    return () => parent?.setOptions({ headerShown: true });
  }, [navigation]);
  return (
    <>
      {/* v2's drawer screens set headerShown: false (every screen carries its own bar). */}
      <Stack.Screen options={{ title: 'AppShell', headerShown: false }} />
      <AppShell
        navItems={DEMO_NAV}
        activeId={active}
        onNavigate={onNavigate}
        navFooter={
          <>
            {overlay && (
              <Dialog open={open} onOpenChange={setOpen}>
                <Button variant="ghost" size="sm" testID="app-shell-about" onPress={() => setOpen(true)}>
                  <Text>About</Text>
                </Button>
                <DialogContent testID="app-shell-about-dialog" showClose>
                  <DialogHeader>
                    <DialogTitle>About</DialogTitle>
                    <DialogDescription>{`v ${APP_VERSION}`}</DialogDescription>
                  </DialogHeader>
                  <DialogFooter>
                    <DialogClose asChild>
                      <Button testID="app-shell-about-done"><Text>Done</Text></Button>
                    </DialogClose>
                  </DialogFooter>
                </DialogContent>
              </Dialog>
            )}
            <Text testID="app-version" className="p-2 text-center text-xs text-sidebar-foreground opacity-50">
              {`v ${APP_VERSION}`}
            </Text>
          </>
        }
        registerBar={ready ? (
          <RegisterBar
            register={register}
            registerId="demo-register"
            online
            multiRegister
            storeName="Demo Store"
            registerName="Front counter"
            cashier={{ name: 'Demo cashier' }}
            syncStatus={<Text className="text-muted-foreground text-sm">Synced</Text>}
            onOpenPanel={() => {}}
          />
        ) : null}
      >
        <View className="flex-1 p-4">
          <Text testID="app-shell-page" className="text-foreground text-lg font-semibold">{page}</Text>
        </View>
      </AppShell>
    </>
  );
}
