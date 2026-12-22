/*
 * ARM test host for the step-5b shim, run under qemu on the CMU's own
 * ld-linux/glibc. It loads the real jciAAPA plugin the way sm_svclauncher
 * does: dlopen(path, RTLD_NOW). With the shim bind-mounted over
 * libaap_interface.so this pulls the shim in as a dependency, so its
 * constructor runs under the car loader before dlopen returns.
 */
void *dlopen(const char *, int);
char *dlerror(void);
int printf(const char *, ...);

__asm__(
    "\t.text\n\t.globl _start\n\t.type _start, %function\n_start:\n"
    "\tmov fp, #0\n\tmov lr, #0\n\tldr r1, [sp], #4\n\tmov r2, sp\n"
    "\tstr r2, [sp, #-4]!\n\tstr r0, [sp, #-4]!\n\tmov ip, #0\n\tstr ip, [sp, #-4]!\n"
    "\tmov r3, #0\n\tldr r0, =main\n\tbl __libc_start_main\n\tbkpt\n\t.ltorg\n");

#define RTLD_NOW 2

int main(int argc, char **argv) {
    void *handle;
    if (argc < 2) return 2;
    handle = dlopen(argv[1], RTLD_NOW);
    if (!handle) {
        printf("dlopen-failed: %s\n", dlerror());
        return 1;
    }
    printf("dlopen-ok\n");
    return 0;
}
